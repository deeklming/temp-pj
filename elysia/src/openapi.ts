import { swagger } from "@elysiajs/swagger";
import { LANGUAGES, SESSION_COOKIE } from "./contracts";

export function apiDocs() {
	const specPath = "/openapi.json";
	const swaggerOptions = { url: specPath, validatorUrl: "none" };
	return swagger({
		provider: "swagger-ui",
		path: "/docs",
		specPath,
		version: "5.35.0",
		documentation: {
			info: { title: "Temp PJ API (Elysia)", version: "1.0.0" },
			components: {
				securitySchemes: { sessionCookie: { type: "apiKey", in: "cookie", name: SESSION_COOKIE } },
			},
		},
		swaggerOptions,
	});
}

function object(properties: object, required = Object.keys(properties)) {
	return { type: "object" as const, properties, required };
}

const string = { type: "string" as const };
const integer = { type: "integer" as const };
const language = { ...string, enum: [...LANGUAGES] };
const user = object({ id: string, nickname: string });
const postFields = {
	id: string,
	title: string,
	language,
	createdAt: { ...string, format: "date-time" },
	updatedAt: { ...string, format: "date-time" },
	author: user,
};
const post = object({ ...postFields, content: string });
const credentials = {
	email: { ...string, format: "email", maxLength: 254 },
	password: { ...string, format: "password", minLength: 8, maxLength: 128 },
};
const postInput = object({
	title: { ...string, minLength: 1, maxLength: 100 },
	content: { ...string, minLength: 1, maxLength: 10000 },
	language,
});
const error = object({ code: string, fieldErrors: { type: "object", additionalProperties: string } }, [
	"code",
]);

function json(description: string, schema: object) {
	return { description, content: { "application/json": { schema } } };
}

function body(schema: object) {
	return {
		required: true,
		content: {
			"application/json": { schema },
			"application/x-www-form-urlencoded": { schema },
			"multipart/form-data": { schema },
		},
	};
}

const auth = { security: [{ sessionCookie: [] }] };
const postId = [{ name: "id", in: "path", required: true, schema: string }];
const cookie = { "Set-Cookie": { description: "Session cookie", schema: string } };
const signedInUser = { ...json("Signed-in user", object({ user })), headers: cookie };
const unauthenticated = json("Authentication required", error);
const forbidden = json("Request forbidden", error);
const invalid = json("Validation failed", error);
const missingPost = json("Post not found", error);

// These details describe the existing manual parsing and validation.
export const apiOperations = {
	health: { responses: { 200: json("Healthy", object({ status: { ...string, enum: ["ok"] } })) } },
	signup: {
		requestBody: body(object({ ...credentials, nickname: { ...string, minLength: 2, maxLength: 30 } })),
		responses: {
			201: signedInUser,
			403: forbidden,
			409: json("Email already registered", error),
			422: invalid,
		},
	},
	signin: {
		requestBody: body(object(credentials)),
		responses: { 200: signedInUser, 401: json("Invalid credentials", error), 403: forbidden, 422: invalid },
	},
	signout: { responses: { 204: { description: "Signed out", headers: cookie }, 403: forbidden } },
	me: {
		...auth,
		responses: { 200: json("Current user", object({ user })), 401: unauthenticated },
	},
	list: {
		parameters: [
			{ name: "language", in: "query", schema: language },
			{ name: "page", in: "query", schema: { ...integer, minimum: 1, default: 1 } },
		],
		responses: {
			200: json(
				"Post page",
				object({
					items: { type: "array", items: object(postFields) },
					page: integer,
					pageSize: integer,
					total: integer,
				}),
			),
			422: invalid,
		},
	},
	detail: { parameters: postId, responses: { 200: json("Post", post), 404: missingPost } },
	create: {
		...auth,
		requestBody: body(postInput),
		responses: { 201: json("Post created", post), 401: unauthenticated, 403: forbidden, 422: invalid },
	},
	update: {
		...auth,
		parameters: postId,
		requestBody: body(postInput),
		responses: {
			200: json("Post updated", post),
			401: unauthenticated,
			403: forbidden,
			404: missingPost,
			422: invalid,
		},
	},
	delete: {
		...auth,
		parameters: postId,
		responses: {
			204: { description: "Post deleted" },
			401: unauthenticated,
			403: forbidden,
			404: missingPost,
		},
	},
};
