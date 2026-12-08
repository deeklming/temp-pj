"""Local server entry point."""

import logging
import sys

import uvicorn

from .config import Settings
from .logging_config import configure_server_logging

logger = logging.getLogger("temppj.server")


def main():
    logging.captureWarnings(True)
    try:
        settings = Settings.from_env()
    except (OSError, ValueError):
        configure_server_logging()
        logger.error("Backend startup failed", extra={"event": "server.start_failed"})
        raise SystemExit(1) from None
    configure_server_logging()
    try:
        run_server(settings)
    except SystemExit as error:
        if error.code:
            logger.error("Backend startup failed", extra={"event": "server.start_failed"})
        raise
    except Exception:  # noqa: BLE001 - Keep startup errors within the JSON logging boundary.
        logger.error("Backend startup failed", extra={"event": "server.start_failed"})
        raise SystemExit(1) from None


def run_server(settings: Settings):
    uvicorn.run(
        "temppj_api.__main__:create_server_app",
        factory=True,
        host=settings.host,
        port=settings.port,
        reload="--reload" in sys.argv,
        ws="websockets",
        ws_max_size=16384,
        ws_max_queue=32,
        access_log=False,
        log_config=None,
    )


def create_server_app():
    configure_server_logging()
    logging.captureWarnings(True)
    from .app import create_app

    return create_app()


if __name__ == "__main__":
    main()
