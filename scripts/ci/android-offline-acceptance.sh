#!/usr/bin/env bash
# The offline acceptance run on an emulator (#11; docs/testing/offline-acceptance.md).
#
#   APK=<app-debug.apk> TEST_APK=<app-debug-androidTest.apk> \
#   RELEASE_PREVIOUS_APK=<previous signed release> RELEASE_APK=<newer signed release> \
#   RELEASE_TEST_APK=<release androidTest APK, same key> \
#   RELEASE_FOREIGN_APK=<the newer release re-signed with another key> OUT=<evidence dir> \
#     bash scripts/ci/android-offline-acceptance.sh
#
# On a booted, clean device: the network goes off BEFORE the app is installed or launched;
# the APK is installed fresh; OFF-01 runs alone as the app's very first launch; the rest of
# the instrumented tests run; OFF-03 straddles a force-stop and OFF-04 a reboot (seed test,
# outside step, verify test). OFF-07 (#12) then replaces the debug app with the PREVIOUS signed
# release, seeds saves, statistics and settings, installs the NEWER signed release over it with
# `adb install -r` (network still off), checks a downgrade and a differently signed APK are
# refused, and verifies. Every run's raw output becomes a JUnit report in $OUT/junit;
# screenshots, logcat and the device state are kept in $OUT for the CI artifact.
# Exit code: non-zero when any step or test failed (every step still runs, so the evidence
# is complete).
#
# LUDEXA_ACCEPTANCE_PART runs one shard on its own clean device (CI runs three in parallel, #125):
#   all     (default) everything below, in order, on one device;
#   launch  OFF-01 (the very first launch) and every unphased test except OFF-02;
#   games   OFF-02 alone (every registered game starts, plays and completes);
#   phased  OFF-03 (force-stop), OFF-04 (reboot) and OFF-07 (the signed upgrade).
# Each part installs fresh with the network off before the app exists. Run
# scripts/ci/check-off-gates.mjs over every part's JUnit reports together.
set -uo pipefail

APP_ID=cr.marin.ludexa
TEST_ID=${APP_ID}.test
RUNNER=${TEST_ID}/androidx.test.runner.AndroidJUnitRunner
PKG=app.ludexa.android
EXPECT_SHELL=${LUDEXA_EXPECT_SHELL:-}
OUT=${OUT:-android-evidence}
HERE=$(cd "$(dirname "$0")" && pwd)
PART=${LUDEXA_ACCEPTANCE_PART:-all}
case "$PART" in all | launch | games | phased) ;; *) echo "unknown LUDEXA_ACCEPTANCE_PART: $PART"; exit 2 ;; esac
runs() { [ "$PART" = all ] || [ "$PART" = "$1" ]; }
OFF01="$PKG.OfflineAcceptanceTest#off01_libraryOpensOfflineAfterOneSignIn"
OFF02="$PKG.OfflineAcceptanceTest#off02_everyRegisteredGameStartsPlaysAndCompletes"
mkdir -p "$OUT/junit" "$OUT/raw" "$OUT/screenshots" "$OUT/logcat"
status=0

log() { printf '\n=== %s\n' "$*"; }
fail() { echo "FAIL: $*"; status=1; }

wait_for_boot() {
  adb wait-for-device
  for _ in $(seq 1 180); do
    [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && return 0
    sleep 2
  done
  return 1
}

# Screen on, unlocked, no lock screen, no "app isn't responding" dialog stealing focus:
# Espresso (and a player) needs the app's window to have focus.
screen_ready() {
  adb shell svc power stayon true || true
  adb shell locksettings set-disabled true >/dev/null 2>&1 || true
  adb shell settings put global hide_error_dialogs 1 >/dev/null 2>&1 || true
  adb shell input keyevent KEYCODE_WAKEUP || true
  adb shell wm dismiss-keyguard || true
  adb shell input keyevent KEYCODE_HOME || true
}

network_off() {
  adb shell cmd connectivity airplane-mode enable
  adb shell svc wifi disable
  adb shell svc data disable
}

# Waits up to 60 s for airplane mode on and no active default network (the radios take a
# few seconds to go down), then asserts it. Right after boot the system can miss the airplane
# mode transition: the setting reads 1 but a network stays up, and enabling it again is a
# no-op. So every 10 s while a network is still active, airplane mode is switched off and on
# again (a real transition) and Wi-Fi and data are switched off again (#62). The assertion
# itself is unchanged. The emulator's cellular modem can reconnect for a moment after the
# radios first go down, so "offline" must hold for 5 checks in a row (5 s) before the assertion.
wait_offline() {
  local quiet=0
  for i in $(seq 1 60); do
    if [ "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = "1" ] &&
      ! adb shell dumpsys connectivity | grep -qE '^Active default network: [0-9]+'; then
      quiet=$((quiet + 1))
      [ "$quiet" -ge 5 ] && break
      sleep 1
      continue
    fi
    quiet=0
    if [ $((i % 10)) -eq 0 ]; then
      echo "a network is still active after ${i} s: switching airplane mode off and on again"
      adb shell cmd connectivity airplane-mode disable
      sleep 2
      network_off
    fi
    sleep 1
  done
  assert_offline "$1"
}

# Prints the device's network state; fails when airplane mode is off or a network is up.
assert_offline() {
  local airplane active
  airplane=$(adb shell settings get global airplane_mode_on | tr -d '\r')
  active=$(adb shell dumpsys connectivity | grep -m1 -E '^Active default network: ' | tr -d '\r')
  echo "airplane_mode_on=$airplane; ${active:-Active default network: (none reported)}"
  [ "$airplane" = "1" ] || { fail "airplane mode is off ($1)"; return 1; }
  if echo "$active" | grep -qE 'Active default network: [0-9]+'; then
    # Which network it is (transport, interface), for the next diagnosis.
    adb shell dumpsys connectivity | sed -n '/^Current Networks:/,/^Status for known UIDs:/p' | grep -E 'NetworkAgentInfo|Transports|InterfaceName' | head -20 || true
    fail "a network is active ($1)"
    return 1
  fi
  return 0
}

# instrument <report name> <expected tests> <am instrument -e arguments...>
instrument() {
  local name=$1 expect=$2
  shift 2
  local args=()
  [ -n "$EXPECT_SHELL" ] && args+=(-e ludexa.expectShell "$EXPECT_SHELL")
  log "instrumentation: $name ($*)"
  adb shell am instrument -w -r "${args[@]}" "$@" "$RUNNER" | tee "$OUT/raw/$name.txt"
  node "$HERE/instrumentation-junit.mjs" "$OUT/raw/$name.txt" "$OUT/junit/$name.xml" "--expect=$expect" || fail "instrumentation run $name"
}

# system_killed <report name>: true only when the run's own logcat lines show that Android
# killed the app for another process (a provider it is bound to, such as Google Play
# services' fonts provider, died) and the app itself threw nothing. Issue #73.
system_killed() {
  local name=$1 lines
  grep -q 'Process crashed' "$OUT/raw/$name.txt" || return 1
  lines=$(adb logcat -d 2>/dev/null | sed -n "/ludexa-ci: begin $name\r\{0,1\}\$/,\$p")
  echo "$lines" | grep -qE "Killing [0-9]+:$APP_ID/[^ ]+ .*depends on provider .* in dying proc " || return 1
  if echo "$lines" | grep -A2 'FATAL EXCEPTION' | grep -q "Process: $APP_ID"; then return 1; fi
  echo "$lines" | grep -E "Killing [0-9]+:$APP_ID/|ANR in " | head -n 5
  return 0
}

# instrument_once_more <report name> <expected tests> <prepare command> <am instrument -e arguments...>
# As instrument, but the run is repeated once, after <prepare command>, when system_killed
# says Android killed the app for another process. An app crash still fails the job.
instrument_once_more() {
  local name=$1 expect=$2 prepare=$3
  shift 3
  local saved=$status
  adb shell log -t ludexa-ci "begin $name" >/dev/null 2>&1 || true
  status=0
  instrument "$name" "$expect" "$@"
  if [ "$status" -ne 0 ] && system_killed "$name"; then
    log "$name: Android killed the app for a dying system process (not an app crash); running it once more (#73)"
    mv "$OUT/raw/$name.txt" "$OUT/raw/$name.system-killed.txt"
    rm -f "$OUT/junit/$name.xml"
    $prepare
    status=0
    instrument "$name" "$expect" "$@"
  fi
  [ "$saved" -ne 0 ] && status=$saved
  return 0
}

# A first launch again: the app's data cleared, the network still off.
first_launch_again() { adb shell pm clear "$APP_ID" >/dev/null; }

pull_evidence() {
  local label=$1
  adb logcat -d -v threadtime > "$OUT/logcat/logcat-$label.txt" 2>&1 || true
  adb pull "/sdcard/Android/data/$APP_ID/files/ludexa-tests/." "$OUT/screenshots/" >/dev/null 2>&1 \
    || adb exec-out run-as "$APP_ID" sh -c 'cd files && tar cf - ludexa-tests 2>/dev/null' | tar xf - -C "$OUT/screenshots" 2>/dev/null \
    || echo "no screenshots to pull ($label)"
}

log "device"
wait_for_boot || { fail "the emulator did not boot"; exit 1; }
adb shell getprop ro.build.version.release
adb shell getprop ro.product.model
screen_ready

log "network off before the app exists on the device"
network_off
wait_offline "before install" || exit 1

log "clean install"
adb uninstall "$APP_ID" >/dev/null 2>&1 || true
adb uninstall "$TEST_ID" >/dev/null 2>&1 || true
adb install "$APK" || { fail "install $APK"; exit 1; }
adb install "$TEST_APK" || { fail "install $TEST_APK"; exit 1; }
adb shell dumpsys package "$APP_ID" | grep -E 'firstInstallTime|versionName' | head -n 2
adb logcat -c || true

log "part: $PART"

if runs launch; then
  # OFF-01 first: the app's very first launch, offline.
  instrument_once_more off01-first-launch 1 first_launch_again -e class "$OFF01"
  assert_offline "after OFF-01"
fi

if [ "$PART" = all ]; then
  # Everything else in one run, except the phased seed/verify tests and OFF-01 (already run).
  instrument_once_more main 2 true -e notAnnotation "$PKG.Phased" -e notClass "$OFF01"
  assert_offline "after the main run"
elif [ "$PART" = launch ]; then
  # Every other unphased test; OFF-02 runs on its own device (part "games").
  instrument_once_more main 2 true -e notAnnotation "$PKG.Phased" -e notClass "$OFF01,$OFF02"
  assert_offline "after the main run"
elif [ "$PART" = games ]; then
  instrument_once_more off02-games 1 first_launch_again -e class "$OFF02"
  assert_offline "after OFF-02"
fi

if runs phased; then

# OFF-03: save, force-stop, relaunch, exact resume.
instrument off03-seed 1 -e class "$PKG.OfflineResumeTest#off03_seed_saveBeforeForceStop"
log "OFF-03: force-stop $APP_ID"
adb shell am force-stop "$APP_ID"
sleep 2
if adb shell pidof "$APP_ID" >/dev/null 2>&1; then fail "$APP_ID still runs after force-stop"; fi
instrument off03-verify 1 -e class "$PKG.OfflineResumeTest#off03_verify_exactResumeAfterForceStop"

# OFF-04: reboot offline keeps profiles and saves.
instrument off04-seed 1 -e class "$PKG.OfflineResumeTest#off04_seed_profilesAndSavesBeforeReboot"
pull_evidence before-reboot
log "OFF-04: reboot"
boot_before=$(adb shell cat /proc/sys/kernel/random/boot_id | tr -d '\r')
adb reboot
sleep 10
wait_for_boot || { fail "the emulator did not come back after the reboot"; exit 1; }
boot_after=$(adb shell cat /proc/sys/kernel/random/boot_id | tr -d '\r')
echo "boot_id before=$boot_before after=$boot_after"
[ -n "$boot_after" ] && [ "$boot_before" != "$boot_after" ] || fail "the device did not reboot (same boot id)"
sleep 5
screen_ready
wait_offline "after the reboot"
instrument off04-verify 1 -e class "$PKG.OfflineResumeTest#off04_verify_profilesAndSavesAfterReboot"
assert_offline "at the end"

pull_evidence after-reboot

# OFF-07 (#12): a signed upgrade over the previous release, offline.
# package_field <name>: the value of `<name>=` in `dumpsys package` (to the end of its line; a
# versionCode line goes on with minSdk=..., so callers keep its first word).
package_field() { adb shell dumpsys package "$APP_ID" | grep -m1 -E "^ *$1=" | sed -E "s/^ *$1=//" | tr -d '\r'; }
version_code() { local v; v=$(package_field versionCode); echo "${v%% *}"; }
# expect_refused <label> <expected PackageManager code> <apk>: the install must fail with that code.
expect_refused() {
  local out
  out=$(adb install -r "$3" 2>&1)
  echo "$out" | tail -n 2
  if echo "$out" | grep -q "$2"; then echo "refused as expected ($1: $2)"; else fail "$1 was not refused with $2"; fi
}
log "OFF-07: signed upgrade"
if [ -z "${RELEASE_PREVIOUS_APK:-}" ] || [ -z "${RELEASE_APK:-}" ] || [ -z "${RELEASE_TEST_APK:-}" ] || [ -z "${RELEASE_FOREIGN_APK:-}" ]; then
  fail "OFF-07 needs RELEASE_PREVIOUS_APK, RELEASE_APK, RELEASE_TEST_APK and RELEASE_FOREIGN_APK (the signed release pair, its test APK, the re-signed copy)"
else
  # The debug build and its test APK carry the SDK debug key: they go first, with their data.
  adb uninstall "$APP_ID" >/dev/null 2>&1 || true
  adb uninstall "$TEST_ID" >/dev/null 2>&1 || true
  wait_offline "before OFF-07"
  if adb install "$RELEASE_PREVIOUS_APK" && adb install "$RELEASE_TEST_APK"; then
    code_before=$(version_code)
    first_before=$(package_field firstInstallTime)
    echo "previous release installed: versionCode=$code_before firstInstallTime=$first_before"
    instrument off07-seed 1 -e class "$PKG.OfflineUpgradeTest#off07_seed_savesStatsAndSettingsBeforeUpgrade"
    pull_evidence off07-before-upgrade
    adb shell am force-stop "$APP_ID"
    assert_offline "before the upgrade"
    log "OFF-07: adb install -r the newer signed release, offline"
    if adb install -r "$RELEASE_APK"; then
      code_after=$(version_code)
      first_after=$(package_field firstInstallTime)
      echo "newer release installed: versionCode=$code_after firstInstallTime=$first_after (lastUpdateTime=$(package_field lastUpdateTime))"
      [ "$code_after" -gt "$code_before" ] 2>/dev/null || fail "versionCode did not increase ($code_before -> $code_after)"
      [ "$first_after" = "$first_before" ] || fail "the upgrade reinstalled the app (firstInstallTime $first_before -> $first_after)"
      # The failure paths: Android keeps the installed build and its data.
      expect_refused "a downgrade to the previous release" INSTALL_FAILED_VERSION_DOWNGRADE "$RELEASE_PREVIOUS_APK"
      # The same build and versionCode, signed with another key: refused on the signature alone.
      expect_refused "the same release signed with another key" INSTALL_FAILED_UPDATE_INCOMPATIBLE "$RELEASE_FOREIGN_APK"
      [ "$(version_code)" = "$code_after" ] || fail "a refused install changed the installed version"
      assert_offline "after the upgrade"
      instrument off07-verify 1 -e class "$PKG.OfflineUpgradeTest#off07_verify_savesStatsAndSettingsAfterUpgrade"
    else
      fail "adb install -r $RELEASE_APK (the signed upgrade) was refused"
    fi
  else
    fail "install the previous signed release ($RELEASE_PREVIOUS_APK) and its test APK"
  fi
  pull_evidence off07-after-upgrade
fi
fi # runs phased

assert_offline "at the very end"
adb shell dumpsys connectivity > "$OUT/connectivity.txt" 2>&1 || true

log "result"
ls -la "$OUT/junit" "$OUT/screenshots" || true
if [ "$status" -ne 0 ]; then echo "offline acceptance: FAILED"; else echo "offline acceptance: all runs passed"; fi
exit "$status"
