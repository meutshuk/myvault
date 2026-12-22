import re
import tomllib
from pathlib import Path

from fastapi.testclient import TestClient

from app import __version__
from app.main import app

client = TestClient(app)
SERVER = Path(__file__).resolve().parents[1]
REPO = SERVER.parents[1]


def test_health_returns_ok_and_the_version() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}


def test_the_version_is_the_same_everywhere_it_is_shown() -> None:
    project = tomllib.loads((SERVER / "pyproject.toml").read_text())
    assert project["project"]["version"] == __version__
    for name in ("docker-compose.yml", "docker-compose.shared.yml"):
        tags = re.findall(r"image: myvault-api:(\S+)", (REPO / name).read_text())
        assert tags == [__version__], name
