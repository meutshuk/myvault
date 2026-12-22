"""The sync server. Raise this with every change that should be deployed, and the same number in
pyproject.toml and the image names in both compose files (tests/test_health.py checks them)."""

__version__ = "0.3.0"
