"""OpenAPI models for the existing, independently validated HTTP contract."""

from typing import Literal

from pydantic import BaseModel, Field

from .contracts import LANGUAGES

SESSION_COOKIE = {
    "type": "apiKey",
    "in": "cookie",
    "name": "temppj_session",
}
COOKIE_HEADER = {"Set-Cookie": {"schema": {"type": "string"}}}
SESSION_REQUIRED = {"security": [{"sessionCookie": []}]}


class HealthBody(BaseModel):
    status: Literal["ok"]


class Credentials(BaseModel):
    email: str = Field(max_length=254, json_schema_extra={"format": "email"})
    password: str = Field(min_length=8, max_length=128, json_schema_extra={"format": "password"})


class SignupBody(Credentials):
    nickname: str = Field(min_length=2, max_length=30)


class PostBody(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    content: str = Field(min_length=1, max_length=10000)
    language: str = Field(json_schema_extra={"enum": list(LANGUAGES)})


class Author(BaseModel):
    id: str
    nickname: str


class UserBody(BaseModel):
    user: Author


class PostSummary(BaseModel):
    id: str
    title: str
    language: str = Field(json_schema_extra={"enum": list(LANGUAGES)})
    author: Author
    createdAt: str = Field(json_schema_extra={"format": "date-time"})
    updatedAt: str = Field(json_schema_extra={"format": "date-time"})


class PostDetail(PostSummary):
    content: str


class PostPage(BaseModel):
    items: list[PostSummary]
    page: int
    pageSize: Literal[12]
    total: int


class ErrorBody(BaseModel):
    code: str
    fieldErrors: dict[str, str] | None = None


def error_responses(*statuses):
    return {status: {"model": ErrorBody} for status in (*statuses, 500)}


def request_body(model):
    return {
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": model.model_json_schema()}},
        }
    }


POST_QUERY = {
    "parameters": [
        {
            "name": "language",
            "in": "query",
            "description": "Filter by language. An empty value lists all languages.",
            "schema": {"type": "string", "enum": ["", *LANGUAGES]},
        },
        {
            "name": "page",
            "in": "query",
            "schema": {"type": "integer", "minimum": 1, "maximum": (2**53 - 1) // 12, "default": 1},
        },
    ]
}
