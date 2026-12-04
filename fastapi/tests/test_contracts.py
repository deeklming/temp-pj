import json
from pathlib import Path

from temppj_api.contracts import validate_auth, validate_post


def test_validation_cases():
    fixture = Path(__file__).resolve().parent / "fixtures/validation-cases.json"
    cases = json.loads(fixture.read_text(encoding="utf-8"))
    for case in cases:
        actual = (
            validate_post(case["input"])
            if case["kind"] == "post"
            else validate_auth(case["input"], case.get("signup", False))
        )
        assert actual == case["errors"], case["name"]
