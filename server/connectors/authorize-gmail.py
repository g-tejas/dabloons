"""Authorize a personal Gmail OAuth desktop client on this PC."""
import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import secrets
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen
import webbrowser

SCOPE = "https://www.googleapis.com/auth/gmail.readonly"


def authorize(client):
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    result = {}

    class Callback(BaseHTTPRequestHandler):
        def log_message(self, *args):
            # The URL contains a one-time authorization code.
            pass

        def do_GET(self):
            url = urlsplit(self.path)
            query = parse_qs(url.query)
            returned_state = query.get("state", [""])[0]
            if url.path != "/oauth" or not secrets.compare_digest(state, returned_state):
                self.send_error(400, "Invalid OAuth callback")
                return
            result["code"] = query.get("code", [None])[0]
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Return to the terminal to finish Dabloons setup.")

    with HTTPServer(("127.0.0.1", 0), Callback) as server:
        redirect = f"http://127.0.0.1:{server.server_port}/oauth"
        url = "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode({
            "client_id": client["client_id"], "redirect_uri": redirect,
            "response_type": "code", "scope": SCOPE, "access_type": "offline",
            "prompt": "select_account consent", "state": state,
            "code_challenge": challenge, "code_challenge_method": "S256",
        })
        print("Sign in with your dedicated Gmail account in your browser.", flush=True)
        if not webbrowser.open(url):
            print(url, flush=True)
        deadline = time.monotonic() + 300
        server.timeout = 1
        while not result and time.monotonic() < deadline:
            server.handle_request()
    if not result.get("code"):
        raise SystemExit("Google sign-in was denied or timed out.")
    request = Request("https://oauth2.googleapis.com/token", data=urlencode({
        "grant_type": "authorization_code", "client_id": client["client_id"],
        "client_secret": client["client_secret"], "redirect_uri": redirect,
        "code": result["code"], "code_verifier": verifier,
    }).encode())
    with urlopen(request, timeout=15) as response:
        tokens = json.load(response)
    if SCOPE not in tokens.get("scope", "").split() or not tokens.get("refresh_token"):
        raise SystemExit("Google did not grant offline read-only Gmail access.")
    profile = Request("https://gmail.googleapis.com/gmail/v1/users/me/profile",
                      headers={"Authorization": "Bearer " + tokens["access_token"]})
    with urlopen(profile, timeout=15) as response:
        mailbox = json.load(response)["emailAddress"]
    print(f"Authorized mailbox: {mailbox}")
    print("Enter these values directly in Dabloons. Keep them out of chat and logs.")
    print("Google OAuth client ID:", client["client_id"])
    print("Google OAuth client secret:", client["client_secret"])
    print("Gmail refresh token:", tokens["refresh_token"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("client_json", type=Path, help="Downloaded Google OAuth Desktop app client JSON")
    args = parser.parse_args()
    try:
        client = json.loads(args.client_json.read_text(encoding="utf-8-sig"))["installed"]
        if not client["client_id"].endswith(".apps.googleusercontent.com"):
            raise ValueError("Invalid client ID")
    except (OSError, ValueError, KeyError, AttributeError):
        raise SystemExit("Supply the downloaded Google OAuth Desktop app client JSON.")
    try:
        authorize(client)
    except HTTPError as error:
        raise SystemExit(f"Google returned HTTP {error.code}. Check that Gmail API is enabled and retry.")
    except URLError:
        raise SystemExit("Couldn't connect to Google. Try again when the network is available.")


if __name__ == "__main__":
    main()
