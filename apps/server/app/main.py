from fastapi import FastAPI

app = FastAPI(
    title="MyVault Sync API",
    version="0.0.0",
    description="Zero-knowledge encrypted vault synchronization.",
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
