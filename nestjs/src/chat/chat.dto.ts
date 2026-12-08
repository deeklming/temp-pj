import { length } from "../common/validation.js";

export class ChatDto {
	@length(1, 1000, "CHAT_LENGTH", true)
	content!: string;
}
