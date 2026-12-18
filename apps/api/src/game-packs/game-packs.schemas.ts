import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** A pack type id (`@ludexa/game-packs`): checked against the registry by the service. */
const typeId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const title = z.string().trim().min(1).max(120);
/** A repository or `.zip` address. The service checks https, credentials and the host. */
const url = z.string().trim().min(1).max(2048);
const ref = z.string().trim().min(1).max(255);

/** `POST /api/admin/game-packs`: add (or replace) a game's pack from a Git address. */
export const addGitPackSchema = z.object({ typeId, title: title.optional(), url, ref: ref.optional() }).strict();

/** `PUT /api/admin/game-packs/:id`: replace the source, rename, or rebuild from the saved address. */
export const updatePackSchema = z.object({ title: title.optional(), url: url.optional(), ref: ref.optional() }).strict();

/** The upload's text fields (multipart), sent before the file. */
export const uploadFieldsSchema = z.object({ typeId, title: title.optional() }).strict();

export class AddGitPackDto extends createZodDto(addGitPackSchema) {}
export class UpdatePackDto extends createZodDto(updatePackSchema) {}
