import { createClient } from "redis";

export function valkeyClient(url: string, reconnect: boolean) {
	return createClient({
		url,
		disableOfflineQueue: true,
		commandsQueueMaxLength: 1024,
		commandOptions: { timeout: 500, rejectInFlight: true },
		socket: {
			connectTimeout: 500,
			reconnectStrategy: reconnect ? (attempt) => Math.min(100 * (attempt + 1), 1000) : false,
		},
	});
}

export type ValkeyClient = ReturnType<typeof valkeyClient>;

export function disconnect(client: ValkeyClient) {
	if (client.isOpen) client.destroy();
}
