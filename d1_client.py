import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional

DEFAULT_ACCOUNT_ID = "2341acbc970507df7cf77ca1ef715718"
DEFAULT_DATABASE_ID = "27f1211f-40da-460d-9591-b2bb8b23b365"


def _load_dotenv(dotenv_path: str = ".env") -> None:
    """Load key=value pairs from a local .env file without overriding existing env vars."""
    if not os.path.exists(dotenv_path):
        return
    with open(dotenv_path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


class D1Error(RuntimeError):
    """Raised when a Cloudflare D1 API call fails or is unconfigured."""


class CloudflareD1Client:
    """Lightweight HTTP client for Cloudflare D1 REST API."""

    def __init__(
        self,
        account_id: Optional[str] = None,
        database_id: Optional[str] = None,
        api_token: Optional[str] = None,
        timeout: int = 15,
    ) -> None:
        _load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
        self.account_id = account_id or os.environ.get("CLOUDFLARE_ACCOUNT_ID") or DEFAULT_ACCOUNT_ID
        self.database_id = database_id or os.environ.get("CLOUDFLARE_D1_DATABASE_ID") or DEFAULT_DATABASE_ID
        self.api_token = api_token if api_token is not None else os.environ.get("CLOUDFLARE_API_TOKEN", "")
        self.timeout = timeout

    @property
    def is_configured(self) -> bool:
        """Return True when account, database, and API token are all present."""
        return bool(
            self.account_id
            and self.database_id
            and self.api_token
            and self.api_token != "your_cloudflare_api_token_with_d1_edit_permission"
        )

    @property
    def query_url(self) -> str:
        return (
            f"https://api.cloudflare.com/client/v4/accounts/{self.account_id}"
            f"/d1/database/{self.database_id}/query"
        )

    def execute(self, sql: str, params: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
        """Execute a parameterized SQL statement against Cloudflare D1 and return rows."""
        if not self.is_configured:
            raise D1Error("CLOUDFLARE_API_TOKEN is not configured.")

        payload: Dict[str, Any] = {"sql": sql}
        if params is not None:
            payload["params"] = params

        req = urllib.request.Request(
            self.query_url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )

        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise D1Error(f"Cloudflare D1 HTTP {exc.code}: {detail}") from exc
        except urllib.error.URLError as exc:
            raise D1Error(f"Cloudflare D1 connection error: {exc.reason}") from exc

        if not body.get("success"):
            raise D1Error(f"Cloudflare D1 API error: {body.get('errors')}")

        statements = body.get("result") or []
        if not statements:
            return []
        first = statements[0]
        if not first.get("success", True):
            raise D1Error(f"Cloudflare D1 SQL error: {first}")
        return first.get("results") or []

    def ensure_schema(self) -> None:
        """Create required tables if they do not already exist."""
        self.execute(
            """
            CREATE TABLE IF NOT EXISTS staff_config (
              id INTEGER PRIMARY KEY CHECK (id = 1),
              config_json TEXT NOT NULL,
              updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            """
        )
        self.execute(
            """
            CREATE TABLE IF NOT EXISTS realisasi_months (
              year INTEGER NOT NULL,
              month INTEGER NOT NULL,
              overrides_json TEXT NOT NULL DEFAULT '{}',
              rolling_logs_json TEXT NOT NULL DEFAULT '[]',
              updated_at TEXT NOT NULL DEFAULT (datetime('now')),
              PRIMARY KEY (year, month)
            );
            """
        )
