from fastapi.testclient import TestClient

from temppj_api.app import create_app
from temppj_api.config import Settings


def test_api_documentation_is_opt_in(monkeypatch):
    for value in ("", "0", "true"):
        monkeypatch.setenv("API_DOCS", value)
        client = TestClient(create_app())
        for path in ("/docs", "/openapi.json", "/redoc"):
            assert client.get(path).status_code == 404


def test_openapi_describes_the_http_contract():
    client = TestClient(create_app(Settings(api_docs=True)))
    assert "SwaggerUIBundle" in client.get("/docs").text
    assert client.get("/redoc").status_code == 200
    spec = client.get("/openapi.json").json()
    assert spec["openapi"].startswith("3.")
    paths = spec["paths"]
    assert sum(len(operations) for operations in paths.values()) == 10
    assert "/api/chat" not in paths
    assert spec["components"]["securitySchemes"]["sessionCookie"]["name"] == "temppj_session"
    assert paths["/api/auth/me"]["get"]["security"] == [{"sessionCookie": []}]
    signin = paths["/api/auth/signin"]["post"]
    body = signin["requestBody"]["content"]["application/json"]["schema"]
    assert set(body["required"]) == {"email", "password"}
    assert "Set-Cookie" in signin["responses"]["200"]["headers"]
    assert {parameter["name"] for parameter in paths["/api/posts"]["get"]["parameters"]} == {
        "language",
        "page",
    }
