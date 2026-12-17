import { describe, expect, it } from 'vitest';
import { ActiveClock } from '../src';
import { FakeClock } from '../src/testing';

describe('ActiveClock', () => {
  it('counts nothing before start, then only foreground unpaused time', () => {
    const fake = new FakeClock();
    const clock = new ActiveClock(fake);
    fake.advance(5_000);
    expect(clock.elapsedMs()).toBe(0);
    clock.start();
    fake.advance(1_000);
    expect(clock.elapsedMs()).toBe(1_000);
    clock.setForeground(false);
    fake.advance(3_600_000); // an hour in the background never counts
    clock.setForeground(true);
    fake.advance(500);
    clock.setPaused(true);
    fake.advance(10_000);
    clock.setPaused(false);
    fake.advance(250);
    expect(clock.elapsedMs()).toBe(1_750);
    clock.stop();
    fake.advance(1_000);
    expect(clock.elapsedMs()).toBe(1_750);
  });

  it('does not start while backgrounded and continues from a saved value', () => {
    const fake = new FakeClock();
    const clock = new ActiveClock(fake, 4_000);
    clock.setForeground(false);
    clock.start();
    fake.advance(1_000);
    expect(clock.isRunning()).toBe(false);
    clock.setForeground(true);
    fake.advance(1_000);
    expect(clock.elapsedMs()).toBe(5_000);
  });
});
