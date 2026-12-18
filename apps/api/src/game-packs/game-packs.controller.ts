import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth, CurrentUser } from '@marinoscar/platform-api/identity';

import { GAME_PACK_REASONS } from './game-packs.errors';
import { AddGitPackDto, UpdatePackDto } from './game-packs.schemas';
import { GamePacksService, MAX_UPLOAD_BYTES, PACK_FILE_FIELD, type UploadPart } from './game-packs.service';

/**
 * `/api/admin/game-packs` (#161): the server's game packs, for administrators
 * (Administration → Game packs). Adding or replacing a pack answers 202 at once
 * with the pack in `processing`; the build job sets `ready` or `failed`.
 *
 * Refusals (`details.reason`): `GAME_PACK_UNKNOWN_TYPE`, `GAME_PACK_BAD_SOURCE`
 * (with `details.code`: `not_https`, `credentials`, `unsupported_host`, …),
 * `GAME_PACK_INVALID_UPLOAD` (400); `GAME_PACK_TOO_LARGE` (413);
 * `GAME_PACK_BUSY`, `GAME_PACK_SOURCE_GONE` (409); `GAME_PACK_NOT_FOUND` (404);
 * `STORAGE_NOT_CONFIGURED` (503).
 */
@ApiTags('Game packs (admin)')
@Controller('admin/game-packs')
export class GamePacksAdminController {
  constructor(private readonly packs: GamePacksService) {}

  @Get()
  @Auth({ permissions: ['game_packs:read'] })
  @ApiOperation({ summary: 'List the game packs and the games that take one (Admin)' })
  list() {
    return this.packs.list();
  }

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @Auth({ permissions: ['game_packs:write'] })
  @ApiOperation({ summary: "Add or replace a game's pack from a Git or .zip address (Admin)", description: 'https only, no credentials in the address; github.com, gitlab.com, codeberg.org repositories or a .zip file address. Built by the `game-packs.build` job.' })
  addFromGit(@CurrentUser('id') userId: string, @Body() body: AddGitPackDto) {
    return this.packs.addFromGit(userId, body);
  }

  @Post('upload')
  @HttpCode(HttpStatus.ACCEPTED)
  @Auth({ permissions: ['game_packs:write'] })
  @ApiOperation({ summary: "Add or replace a game's pack from an uploaded .zip (Admin)", description: `Multipart: \`typeId\` and optional \`title\`, then the .zip in \`${PACK_FILE_FIELD}\` (at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB). Streamed to storage, never buffered.` })
  upload(@Req() req: unknown, @CurrentUser('id') userId: string) {
    const multipart = req as { parts?: (options: unknown) => AsyncIterable<UploadPart>; isMultipart?: () => boolean };
    if (typeof multipart.parts !== 'function' || (multipart.isMultipart && !multipart.isMultipart())) {
      throw new BadRequestException({ message: `Expected multipart/form-data with the .zip in the "${PACK_FILE_FIELD}" field.`, details: { reason: GAME_PACK_REASONS.INVALID_UPLOAD } });
    }
    return this.packs.addFromUpload(userId, multipart.parts({ limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 4, fieldSize: 1024 } }));
  }

  @Put(':id')
  @HttpCode(HttpStatus.ACCEPTED)
  @Auth({ permissions: ['game_packs:write'] })
  @ApiOperation({ summary: 'Rename, change the address, or rebuild from the saved address (Admin)' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdatePackDto) {
    return this.packs.update(id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth({ permissions: ['game_packs:write'] })
  @ApiOperation({ summary: 'Remove a game pack and its files (Admin)' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.packs.remove(id);
  }
}
