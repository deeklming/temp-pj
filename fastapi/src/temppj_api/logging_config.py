"""Date-named logs without request bodies, credentials or query strings."""

import json
import logging
import os
import sys
from datetime import UTC, datetime
from pathlib import Path


class DailyFileHandler(logging.Handler):
    def __init__(self, directory: Path, on_failure=None):
        super().__init__()
        self.directory = directory
        self.stream = None
        self.day = None
        self.on_failure = on_failure
        self.failed = False

    def emit(self, record: logging.LogRecord) -> None:
        if self.failed:
            return
        try:
            day = datetime.now().strftime("%Y-%m-%d")
            if day != self.day:
                if self.stream:
                    self.stream.close()
                self.directory.mkdir(parents=True, exist_ok=True)
                self.stream = (self.directory / f"{day}.log").open("a", encoding="utf-8")
                self.day = day
            self.stream.write(self.format(record) + "\n")
            self.stream.flush()
        except (OSError, ValueError):
            if self.on_failure is None:
                self.handleError(record)
            else:
                self.failed = True
                self.on_failure()

    def close(self) -> None:
        if self.stream:
            self.stream.close()
        super().close()


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        event = getattr(record, "event", "app.log")
        timestamp = datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds")
        fields = {
            "time": timestamp.replace("+00:00", "Z"),
            "level": "WARN" if record.levelno == logging.WARNING else record.levelname.upper(),
            "service": "fastapi",
            "event": event,
            "msg": record.getMessage(),
        }
        for key in ("method", "path", "status", "duration_ms", "error_type"):
            if hasattr(record, key):
                fields[key] = getattr(record, key)
        return json.dumps(fields, separators=(",", ":"))


class UvicornHandler(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        logger = logging.getLogger("temppj.server")
        message = record.msg if isinstance(record.msg, str) else ""
        if message.startswith("Uvicorn running on "):
            logger.info("Backend ready", extra={"event": "server.started"})
        elif message.startswith("Finished server process "):
            logger.info("Backend stopped", extra={"event": "server.stopped"})
        elif record.levelno >= logging.WARNING:
            fields = {"event": "framework.log"}
            if record.exc_info and record.exc_info[0]:
                fields["error_type"] = record.exc_info[0].__name__
            message = (
                "Python runtime warning" if record.name == "py.warnings" else "Uvicorn diagnostic"
            )
            logger.log(record.levelno, message, extra=fields)


def configure_server_logging(directory: Path | None = None) -> None:
    directory = directory or Path(__file__).resolve().parents[2] / "logs"
    logger = logging.getLogger("temppj")
    for handler in logger.handlers:
        handler.close()
    stdout = logging.StreamHandler(sys.stdout)
    formatter = JsonFormatter()
    stdout.setFormatter(formatter)
    logger.handlers[:] = [stdout]
    if os.getenv("LOG_TO_FILE") == "1":

        def report_file_failure():
            stdout.handle(
                logging.LogRecord(
                    "temppj", logging.WARNING, "", 0, "Daily log file write failed", (), None
                )
            )

        daily = DailyFileHandler(directory, on_failure=report_file_failure)
        daily.setFormatter(formatter)
        logger.addHandler(daily)
    logger.setLevel(logging.INFO)
    logger.propagate = False
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "py.warnings"):
        uvicorn_logger = logging.getLogger(name)
        uvicorn_logger.handlers[:] = [
            logging.NullHandler() if name == "uvicorn.access" else UvicornHandler()
        ]
        uvicorn_logger.setLevel(logging.INFO)
        uvicorn_logger.propagate = False


def configure_logging(directory: Path | None = None) -> None:
    directory = directory or Path(__file__).resolve().parents[2] / "logs"
    logger = logging.getLogger("temppj")
    for handler in logger.handlers:
        handler.close()
    logger.handlers.clear()
    formatter = logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
    for handler in (logging.StreamHandler(), DailyFileHandler(directory)):
        handler.setFormatter(formatter)
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False
    # Uvicorn's WebSocket INFO logs include query strings on uvicorn.error.
    # Application logs supply sanitized request paths and lifecycle events instead.
    for name in ("uvicorn", "uvicorn.access", "uvicorn.error"):
        server_logger = logging.getLogger(name)
        server_logger.handlers.clear()
        server_logger.addHandler(logging.NullHandler())
        server_logger.propagate = False
