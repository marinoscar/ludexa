-- CreateTable
CREATE TABLE "game_packs" (
    "id" UUID NOT NULL,
    "type_id" VARCHAR(64) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "error_code" VARCHAR(32),
    "error_detail" VARCHAR(300),
    "source_kind" VARCHAR(8) NOT NULL,
    "source_url" VARCHAR(2048),
    "source_ref" VARCHAR(255),
    "source_key" VARCHAR(512),
    "object_key" VARCHAR(512),
    "sha256" CHAR(64),
    "size_bytes" BIGINT,
    "content_version" INTEGER NOT NULL DEFAULT 0,
    "file_count" INTEGER,
    "built_at" TIMESTAMPTZ,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "game_packs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "game_packs_type_id_key" ON "game_packs"("type_id");

-- AddForeignKey
ALTER TABLE "game_packs" ADD CONSTRAINT "game_packs_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
