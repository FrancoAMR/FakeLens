"""Single-worker admission control. No request bodies, raw tokens or IPs on disk."""
import argparse
import hashlib
import os
import re
import secrets
import sqlite3
import sys
import time
from collections import deque
from contextlib import closing
from pathlib import Path

from fastapi import HTTPException, Request

DB = Path(os.getenv("FAKELENS_DB", "/state/access.sqlite3"))


def limited(seconds: int) -> HTTPException:
    return HTTPException(429, "Límite de evaluación.", headers={"Retry-After": str(max(1, seconds))})


class Access:
    def __init__(self, path: Path, daily: int, total: int):
        if min(daily, total) < 1:
            raise ValueError("Cuotas inválidas")
        self.path, self.daily, self.total = path, daily, total
        self.windows: dict[tuple, deque] = {}
        with closing(self.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS evaluator (
                    name TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL,
                    expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS quota (
                    day INTEGER, name TEXT, used INTEGER NOT NULL,
                    PRIMARY KEY(day, name)
                );
            """)

    def connect(self):
        return sqlite3.connect(self.path, timeout=0.25)

    def issue(self, name: str, hours: int) -> str:
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,40}", name) or not 1 <= hours <= 720:
            raise ValueError("Use un alias de 1–40 caracteres y 1–720 horas.")
        token = secrets.token_urlsafe(32)
        with closing(self.connect()) as db, db:
            db.execute("INSERT INTO evaluator(name,digest,expires) VALUES(?,?,?)",
                       (name, hashlib.sha256(token.encode()).hexdigest(), int(time.time()) + hours * 3600))
        return token

    def revoke(self, name: str):
        with closing(self.connect()) as db, db:
            if not db.execute("UPDATE evaluator SET revoked=1 WHERE name=?", (name,)).rowcount:
                raise ValueError("Alias inexistente")

    def authenticate(self, header: str) -> str:
        if not re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", header):
            raise HTTPException(401, "Acceso requerido", headers={"WWW-Authenticate": "Bearer"})
        digest = hashlib.sha256(header[7:].encode()).hexdigest()
        with closing(self.connect()) as db:
            row = db.execute("SELECT name,expires,revoked FROM evaluator WHERE digest=?", (digest,)).fetchone()
        if not row:
            raise HTTPException(401, "Acceso inválido", headers={"WWW-Authenticate": "Bearer"})
        if row[2] or row[1] <= time.time():
            raise HTTPException(403, "Acceso vencido o revocado")
        return row[0]

    def rate(self, key: tuple, limit: int):
        now = time.monotonic()
        if len(self.windows) >= 4096 and key not in self.windows:
            self.windows = {k: q for k, q in self.windows.items() if q and q[-1] > now - 60}
            if len(self.windows) >= 4096:
                raise limited(60)
        q = self.windows.setdefault(key, deque())
        while q and q[0] <= now - 60:
            q.popleft()
        if len(q) >= limit:
            raise limited(int(q[0] + 60 - now) + 1)
        q.append(now)

    def admit(self, owner: str, ip: str):
        self.rate(("start", owner), 3)
        self.rate(("starts-ip", ip), 6)
        now = int(time.time())
        day = now // 86400
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM quota WHERE day < ?", (day,))
            for name, cap in ((owner, self.daily), ("*", self.total)):
                result = db.execute("""
                    INSERT INTO quota(day,name,used) VALUES(?,?,1)
                    ON CONFLICT(day,name) DO UPDATE SET used=used+1 WHERE used < ?
                """, (day, name, cap))
                if not result.rowcount:
                    raise limited(86400 - now % 86400)

    def authorize(self, request: Request):
        # Uvicorn trusts the forwarding header only from the dedicated proxy.
        ip = request.client.host if request.client else "unknown"
        if request.url.path == "/healthz":
            self.rate(("health", ip), 30)
            return
        self.rate(("ip", ip), 90)
        owner = self.authenticate(request.headers.get("authorization", ""))
        self.rate((request.method, owner), 30 if request.method == "GET" else 12)
        request.state.owner = owner
        request.state.ip = ip


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["issue", "revoke"])
    parser.add_argument("name")
    parser.add_argument("--hours", type=int, default=24)
    args = parser.parse_args()
    os.umask(0o077)
    access = Access(DB, 1, 1)
    try:
        if args.action == "issue":
            if not sys.stdout.isatty():
                parser.error("Emita solo en una terminal privada interactiva.")
            print(access.issue(args.name, args.hours))
        else:
            access.revoke(args.name)
            print("Revocado.")
    except (ValueError, sqlite3.IntegrityError):
        parser.error("Alias inválido, repetido o inexistente, o duración fuera de 1–720 h.")
