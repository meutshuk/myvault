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
    for name in ("docker-compose.yml", "docker-compose.shared.yml", "docker-compose.beta.yml"):
        tags = re.findall(r"image: myvault-api(?:-beta)?:(\S+)", (REPO / name).read_text())
        assert tags == [__version__], name


def test_the_beta_stack_shares_nothing_with_the_real_one() -> None:
    """It has its own database, network and tunnel, so it can never reach the real vaults."""

    def names(file: str) -> set[str]:
        text = (REPO / file).read_text()
        found = re.findall(r"^name: (\S+)|^  (myvault\S*):$|container_name: (\S+)", text, re.M)
        found += re.findall(r"image: ([^:\s]+)()()", text)
        found += re.findall(r"asyncpg://(\w+):.*/(\w+)()$", text, re.M)
        return {name for match in found for name in match if name}

    real, beta = names("docker-compose.shared.yml"), names("docker-compose.beta.yml")
    assert real == {"myvault", "myvault-api"}
    assert {"myvault-beta", "myvault-api-beta", "myvault-db-beta", "myvault_beta"} <= beta
    assert not real & beta
    text = (REPO / "docker-compose.beta.yml").read_text()
    assert "@myvault-db-beta:5432/" in text
    assert "external:" not in text and "ports:" not in text
