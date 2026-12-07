import io
import json
from dataclasses import asdict
from types import SimpleNamespace
from urllib.error import HTTPError

import pytest

from cross_model_extractor.loader import make_sheet_dump
from cross_model_extractor.models import TokenUsage
from cross_model_extractor.providers import PROMPT, OpenAICompatibleProvider, ProviderError


@pytest.fixture
def provider(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "mock-credential")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://example.invalid/v1/")
    return OpenAICompatibleProvider("test-model", timeout=20)


def test_chat_completions_request_and_response(provider, monkeypatch, example):
    envelope = {
        "choices": [{"message": {"content": json.dumps(asdict(example.answer))}}],
        "usage": {"prompt_tokens": 102, "completion_tokens": 23},
    }

    def respond(request, timeout):
        assert request.full_url == "https://example.invalid/v1/chat/completions"
        assert request.get_method() == "POST"
        assert request.get_header("Authorization") == "Bearer mock-credential"
        assert request.get_header("Content-type") == "application/json"
        body = json.loads(request.data)
        assert body["model"] == "test-model"
        assert body["response_format"] == {"type": "json_object"}
        assert body["messages"][0] == {"role": "system", "content": PROMPT}
        assert json.loads(body["messages"][1]["content"]) == {
            "sheets": json.loads(make_sheet_dump(example.sheets)),
            "catalog": [asdict(item) for item in example.catalog],
        }
        assert timeout == 20
        return io.BytesIO(json.dumps(envelope).encode())

    monkeypatch.setattr("cross_model_extractor.providers.urlopen", respond)
    output = provider.extract(make_sheet_dump(example.sheets), example.catalog, PROMPT)
    assert output.formulas == example.answer.formulas
    assert output.confidence == example.answer.confidence
    assert output.usage == TokenUsage(102, 23)


@pytest.mark.parametrize(("code", "transient"), [(401, False), (429, True), (503, True)])
def test_http_errors_are_classified_without_response_body(
    provider, monkeypatch, example, code, transient
):
    def respond(request, timeout):
        raise HTTPError(request.full_url, code, "reason", {}, io.BytesIO(b"private response"))

    monkeypatch.setattr("cross_model_extractor.providers.urlopen", respond)
    with pytest.raises(ProviderError, match=f"Provider returned HTTP {code}") as captured:
        provider.extract(make_sheet_dump(example.sheets), example.catalog, PROMPT)
    assert captured.value.transient is transient
    assert "private response" not in str(captured.value)


@pytest.mark.parametrize("confidence", [True, -1, 101, float("nan")])
def test_invalid_model_confidence_keeps_known_usage(provider, monkeypatch, example, confidence):
    envelope = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "confidence": confidence,
                            "formulas": [],
                        }
                    )
                }
            }
        ],
        "usage": {"prompt_tokens": 7, "completion_tokens": 3},
    }
    monkeypatch.setattr(
        "cross_model_extractor.providers.urlopen",
        lambda *args, **kwargs: io.BytesIO(json.dumps(envelope).encode()),
    )
    with pytest.raises(ProviderError, match="extraction schema") as captured:
        provider.extract(make_sheet_dump(example.sheets), example.catalog, PROMPT)
    assert captured.value.usage == TokenUsage(7, 3)
    assert not captured.value.transient


def test_provider_requires_environment_key(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(ValueError, match="OPENAI_API_KEY"):
        OpenAICompatibleProvider("test-model")


@pytest.mark.parametrize("host", ["example.invalid", "localhost.example.invalid", "127.0.0.2"])
def test_provider_requires_https_for_remote_hosts(monkeypatch, host):
    monkeypatch.setenv("OPENAI_API_KEY", "mock-credential")
    monkeypatch.setenv("OPENAI_BASE_URL", f"http://{host}/v1")
    with pytest.raises(ValueError, match="requires HTTPS"):
        OpenAICompatibleProvider("test-model")


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "[::1]"])
def test_provider_allows_direct_http_for_loopback(monkeypatch, example, host):
    monkeypatch.setenv("OPENAI_API_KEY", "mock-credential")
    monkeypatch.setenv("OPENAI_BASE_URL", f"http://{host}:8000/v1")
    provider = OpenAICompatibleProvider("test-model")

    def respond(request, timeout):
        assert request.full_url == f"http://{host}:8000/v1/chat/completions"
        assert request.get_header("Authorization") == "Bearer mock-credential"
        envelope = {"choices": [{"message": {"content": json.dumps(asdict(example.answer))}}]}
        return io.BytesIO(json.dumps(envelope).encode())

    def direct_opener(proxy_handler):
        assert proxy_handler.proxies == {}
        return SimpleNamespace(open=respond)

    monkeypatch.setattr("cross_model_extractor.providers.build_opener", direct_opener)
    output = provider.extract(make_sheet_dump(example.sheets), example.catalog, PROMPT)
    assert output.formulas == example.answer.formulas


@pytest.mark.parametrize(
    "usage", [{"prompt_tokens": 7}, {"prompt_tokens": 7, "completion_tokens": "3"}]
)
def test_invalid_usage_preserves_valid_extraction(provider, monkeypatch, example, usage):
    envelope = {
        "choices": [{"message": {"content": json.dumps(asdict(example.answer))}}],
        "usage": usage,
    }
    monkeypatch.setattr(
        "cross_model_extractor.providers.urlopen",
        lambda *args, **kwargs: io.BytesIO(json.dumps(envelope).encode()),
    )
    output = provider.extract(make_sheet_dump(example.sheets), example.catalog, PROMPT)
    assert output.formulas == example.answer.formulas
    assert output.confidence == example.answer.confidence
    assert output.usage is None


def test_truncated_response_counts_usage_but_cannot_pass(provider, monkeypatch, example):
    envelope = {
        "choices": [
            {
                "finish_reason": "length",
                "message": {"content": json.dumps(asdict(example.answer))},
            }
        ],
        "usage": {"prompt_tokens": 7, "completion_tokens": 3},
    }
    monkeypatch.setattr(
        "cross_model_extractor.providers.urlopen",
        lambda *args, **kwargs: io.BytesIO(json.dumps(envelope).encode()),
    )
    with pytest.raises(ProviderError) as captured:
        provider.extract(make_sheet_dump(example.sheets), example.catalog, PROMPT)
    assert captured.value.usage == TokenUsage(7, 3)
