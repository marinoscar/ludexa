-- CreateTable
CREATE TABLE "sync_results" (
    "user_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "profile_key" UUID NOT NULL,
    "game_id" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "payload_version" INTEGER NOT NULL,
    "server_revision" BIGINT NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_results_pkey" PRIMARY KEY ("user_id","id")
);

-- CreateTable
CREATE TABLE "sync_achievements" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "profile_key" UUID NOT NULL,
    "game_id" VARCHAR(64) NOT NULL,
    "achievement_id" VARCHAR(128) NOT NULL,
    "unlocked_at" TIMESTAMPTZ NOT NULL,
    "payload" JSONB NOT NULL,
    "payload_version" INTEGER NOT NULL,
    "server_revision" BIGINT NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_achievements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_settings" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "profile_key" UUID NOT NULL,
    "scope_key" VARCHAR(80) NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "value" JSONB NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "client_updated_at" TIMESTAMPTZ NOT NULL,
    "payload_version" INTEGER NOT NULL,
    "server_revision" BIGINT NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_operations" (
    "user_id" UUID NOT NULL,
    "op_id" UUID NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_operations_pkey" PRIMARY KEY ("user_id","op_id")
);

-- CreateTable
CREATE TABLE "sync_cursors" (
    "user_id" UUID NOT NULL,
    "revision" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "sync_cursors_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE INDEX "sync_results_user_id_server_revision_idx" ON "sync_results"("user_id", "server_revision");

-- CreateIndex
CREATE INDEX "sync_achievements_user_id_server_revision_idx" ON "sync_achievements"("user_id", "server_revision");

-- CreateIndex
CREATE UNIQUE INDEX "sync_achievements_user_id_profile_key_game_id_achievement_i_key" ON "sync_achievements"("user_id", "profile_key", "game_id", "achievement_id");

-- CreateIndex
CREATE INDEX "sync_settings_user_id_server_revision_idx" ON "sync_settings"("user_id", "server_revision");

-- CreateIndex
CREATE UNIQUE INDEX "sync_settings_user_id_profile_key_scope_key_key_key" ON "sync_settings"("user_id", "profile_key", "scope_key", "key");

-- AddForeignKey
ALTER TABLE "sync_results" ADD CONSTRAINT "sync_results_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_achievements" ADD CONSTRAINT "sync_achievements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_settings" ADD CONSTRAINT "sync_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_operations" ADD CONSTRAINT "sync_operations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_cursors" ADD CONSTRAINT "sync_cursors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
