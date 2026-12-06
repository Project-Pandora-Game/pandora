import * as z from 'zod';
import { AccountIdSchema, type AccountId } from '../../../account/account.ts';
import { AccountOnlineStatusSchema, AccountRoleInfoSchema } from '../../../account/index.ts';
import { BotIdSchema, PandoraBotSpacePermissionListSchema, type BotId, type PandoraBotSpacePermissionList } from '../../../bots/botBaseTypes.ts';
import { CharacterIdSchema, CharacterSpaceAssignmentSchema } from '../../../character/index.ts';
import { ChatMessageDirectoryActionSchema } from '../../../chat/chat.ts';
import { SpaceIdSchema, SpaceLeaveReasonSchema } from '../../../space/space.ts';
import { SpaceDataSchema } from '../../../space/spaceData.ts';
import { SpaceSwitchCharacterStatusPermissionSchema, SpaceSwitchStatusSchema } from '../../../space/spaceSwitch.ts';
import { Satisfies } from '../../../utility/misc.ts';
import type { SocketInterfaceDefinition, SocketInterfaceDefinitionVerified, SocketInterfaceHandlerPromiseResult, SocketInterfaceHandlerResult, SocketInterfaceRequest, SocketInterfaceResponse } from '../../helpers.ts';

export const ShardAccountDefinitionSchema = z.object({
	id: z.number(),
	displayName: z.string(),
	roles: AccountRoleInfoSchema.optional(),
	/** Flag indicating the account has been disabled in Pandora. */
	disabledAccount: z.literal(true).optional(),
	onlineStatus: AccountOnlineStatusSchema,
});
export type IShardAccountDefinition = z.infer<typeof ShardAccountDefinitionSchema>;

export const ShardCharacterDefinitionSchema = z.object({
	id: CharacterIdSchema,
	account: ShardAccountDefinitionSchema,
	accessId: z.string(),
	/** Secret for client to connect; `null` means this character is only loaded in a space, but not connected to by any client ("offline") */
	connectSecret: z.string().nullable(),
	/** Which space this character is in; `null` means this character is in their personal space */
	space: CharacterSpaceAssignmentSchema,
});
export type IShardCharacterDefinition = z.infer<typeof ShardCharacterDefinitionSchema>;

export interface ShardSpaceBotState {
	/** Bot assigned to the space. */
	bot: BotId;
	/** Name of the bot */
	name: string;
	/** Account id of the bot's creator. */
	creatorId: AccountId;
	/** Account display name of the bot's creator. */
	creatorName: string;

	/** Actual effective permissions the bot has. */
	permissions: PandoraBotSpacePermissionList;
	/** Connection secret for bot's connections. */
	connectSecret: string;
}
export const ShardSpaceBotStateSchema: z.ZodType<ShardSpaceBotState> = z.object({
	bot: BotIdSchema,
	name: z.string(),
	creatorId: AccountIdSchema,
	creatorName: z.string(),
	permissions: PandoraBotSpacePermissionListSchema,
	connectSecret: z.string(),
});

export const ShardSpaceDefinitionSchema = SpaceDataSchema.pick({
	id: true,
	config: true,
	accessId: true,
	owners: true,
	ownerInvites: true,
}).extend({
	spaceSwitchStatus: SpaceSwitchStatusSchema.array(),
	/** State of the space's bot. This is the actual bot configuration for Shard - `config.bot` is ignored. */
	botState: ShardSpaceBotStateSchema.nullable(),
});
export type IShardSpaceDefinition = z.infer<typeof ShardSpaceDefinitionSchema>;

export const SpaceCharacterRemovalSchema = z.object({
	character: CharacterIdSchema,
	reason: SpaceLeaveReasonSchema,
	/** Ordered per space by Directory, so a retried update cannot repeat the cleanup. */
	directoryTime: z.number().int().nonnegative().optional(),
});
export type SpaceCharacterRemoval = z.infer<typeof SpaceCharacterRemovalSchema>;

export const DirectoryShardUpdateSchema = z.object({
	/** List of characters connected to this shard (both outside and in room) */
	characters: ShardCharacterDefinitionSchema.array(),
	/** List of spaces which are loaded on this shard */
	spaces: ShardSpaceDefinitionSchema.array(),
	messages: z.record(SpaceIdSchema, ChatMessageDirectoryActionSchema.array()),
	/** Characters that were intentionally removed from loaded spaces and need room-state cleanup */
	spaceCharacterRemovals: z.record(SpaceIdSchema, SpaceCharacterRemovalSchema.array()),
});
export type IDirectoryShardUpdate = z.infer<typeof DirectoryShardUpdateSchema>;

/** Directory->Shard messages */
export const DirectoryShardSchema = {
	update: {
		request: DirectoryShardUpdateSchema.partial(),
		response: z.object({}),
	},
	stop: {
		request: z.object({}),
		response: z.object({}),
	},
	//#region Space manipulation
	spaceCheckCanLeave: {
		request: z.object({
			character: CharacterIdSchema,
		}),
		response: z.object({
			result: z.enum(['ok', 'targetNotFound', 'restricted', 'inRoomDevice']),
		}),
	},
	spaceSwitchPermissionCheck: {
		request: z.object({
			actor: CharacterIdSchema,
			target: CharacterIdSchema,
		}),
		response: z.discriminatedUnion('result', [
			z.object({
				result: z.literal('ok'),
				permission: SpaceSwitchCharacterStatusPermissionSchema,
			}),
			z.object({
				result: z.literal('notFound'),
			}),
		]),
	},
	//#endregion
} as const satisfies SocketInterfaceDefinition;

export type IDirectoryShard = Satisfies<typeof DirectoryShardSchema, SocketInterfaceDefinitionVerified<typeof DirectoryShardSchema>>;
export type IDirectoryShardArgument = SocketInterfaceRequest<IDirectoryShard>;
export type IDirectoryShardResult = SocketInterfaceHandlerResult<IDirectoryShard>;
export type IDirectoryShardPromiseResult = SocketInterfaceHandlerPromiseResult<IDirectoryShard>;
export type IDirectoryShardNormalResult = SocketInterfaceResponse<IDirectoryShard>;
