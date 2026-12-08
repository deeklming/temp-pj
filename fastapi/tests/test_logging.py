import json
import logging
from datetime import datetime

from temppj_api.logging_config import configure_logging, configure_server_logging


def test_daily_logging_and_uvicorn_privacy(tmp_path):
    configure_logging(tmp_path)
    logging.getLogger("temppj.api").info("GET /api/health 200")
    logging.getLogger("uvicorn.error").info("/api/chat?secret=private-cookie")
    path = tmp_path / f"{datetime.now():%Y-%m-%d}.log"
    contents = path.read_text(encoding="utf-8")
    assert "GET /api/health 200" in contents
    assert "private-cookie" not in contents
    configure_logging()


def test_server_json_and_optional_daily_file(tmp_path, monkeypatch, capsys):
    for name in ("temppj", "uvicorn", "uvicorn.error", "uvicorn.access", "py.warnings"):
        logger = logging.getLogger(name)
        monkeypatch.setattr(logger, "handlers", [])
        monkeypatch.setattr(logger, "propagate", logger.propagate)
        monkeypatch.setattr(logger, "level", logger.level)
    target = tmp_path / "logs"
    monkeypatch.delenv("LOG_TO_FILE", raising=False)
    configure_server_logging(target)
    app_logger = logging.getLogger("temppj.api")
    app_logger.info("Two\nlines")
    logging.getLogger("uvicorn.error").error("Request failed at /api/chat?cookie=secret")
    captured = capsys.readouterr()
    records = [json.loads(line) for line in captured.out.splitlines()]
    assert records[0]["msg"] == "Two\nlines"
    assert records[0]["event"] == "app.log"
    assert records[0]["service"] == "fastapi"
    assert records[0]["time"].endswith("Z")
    assert records[1]["event"] == "framework.log"
    assert "secret" not in captured.out
    assert not captured.err
    assert not target.exists()

    monkeypatch.setenv("LOG_TO_FILE", "1")
    configure_server_logging(target)
    app_logger.info("File enabled")
    assert next(target.iterdir()).read_text(encoding="utf-8") == capsys.readouterr().out
    blocked = tmp_path / "blocked"
    blocked.touch()
    configure_server_logging(blocked)
    app_logger.info("First")
    app_logger.info("Second")
    captured = capsys.readouterr()
    assert [json.loads(line)["msg"] for line in captured.out.splitlines()] == [
        "First",
        "Daily log file write failed",
        "Second",
    ]
    assert not captured.err
    for handler in logging.getLogger("temppj").handlers:
        handler.close()
