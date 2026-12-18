"""Local Chromium verification with the repository's exact Firebase dependency.

No hosted login or external OAuth transaction is performed. All non-local network
requests are intercepted. The positive control verifies script admission only,
not successful authentication.
"""
import json
import re
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = Path('/workspace/scratch/cf851ce4a273')
OUT = ROOT / 'verify3_evidence/browser'
BE = ROOT / 'pantheon_v23_publish'
SHA = 'a4a7056ff533d9b5af655055971ddd13cdb5eabd'
policies = {}
sources = {
    'dev': 'deploy/caddy/dev.Caddyfile.tmpl',
    'staging': 'deploy/staging/Caddyfile.staging.tmpl',
    'production': 'deploy/production/Caddyfile',
}
for name, path in sources.items():
    text = subprocess.check_output(['git', 'show', SHA + ':' + path], cwd=BE, text=True)
    policy = next(p for p in re.findall(r'Content-Security-Policy "([^\n]+)"', text) if 'script-src' in p)
    for token in ['__BFF_HOST__', '__STAGING_BFF_HOST__', '{$PROD_BFF_HOST}']:
        policy = policy.replace(token, 'api.audit.invalid')
    policies[name] = policy
policies['positive_control_script_admission'] = policies['production'].replace(
    "script-src 'self'", "script-src 'self' https://apis.google.com"
)
index = b'<!doctype html><html><body><button id="google">Google popup</button><script type="module" src="/bundle.js"></script></body></html>'

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        route = urlparse(self.path).path
        if route == '/bundle.js':
            payload, content_type = (OUT / 'firebase_popup_bundle.js').read_bytes(), 'text/javascript'
            policy = None
        else:
            payload, content_type = index, 'text/html'
            policy = policies.get(route.lstrip('/'), policies['production'])
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Cache-Control', 'no-store')
        if policy:
            self.send_header('Content-Security-Policy', policy)
        self.end_headers()
        self.wfile.write(payload)
    def log_message(self, *_):
        pass

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
origin = f'http://127.0.0.1:{server.server_port}'
results = []
def wait_audit(page, predicate, timeout=10):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        last = page.evaluate('window.audit || null')
        if predicate(last):
            return last
        page.wait_for_timeout(50)
    raise AssertionError({'timed_out_waiting_for_sdk': last})

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=str(OUT / 'chromium-headless'), headless=True, args=['--no-sandbox', '--disable-gpu'])
        browser_version = browser.version
        for name, policy in policies.items():
            context = browser.new_context()
            page = context.new_page()
            external_requests, console_errors = [], []
            def route_request(route):
                url = route.request.url
                if url.startswith(origin + '/'):
                    route.continue_()
                    return
                external_requests.append(url)
                if url.startswith('https://apis.google.com/js/api.js'):
                    route.fulfill(status=200, content_type='text/javascript', body='window.audit.gapiScriptAdmitted = true;')
                elif url.startswith('https://identitytoolkit.googleapis.com/'):
                    route.fulfill(status=200, content_type='application/json', body=json.dumps({'authorizedDomains': ['127.0.0.1', 'audit-only.firebaseapp.com']}))
                else:
                    route.abort()
            page.route('**/*', route_request)
            page.on('console', lambda message: console_errors.append(message.text) if message.type == 'error' else None)
            response = page.goto(origin + '/' + name)
            wait_audit(page, lambda data: data and data.get('bundleLoaded'))
            page.click('#google')
            if name.startswith('positive_control'):
                wait_audit(page, lambda data: data.get('gapiScriptAdmitted') is True)
            else:
                wait_audit(page, lambda data: data.get('popupError') is not None)
            data = page.evaluate('window.audit')
            blocked = any(v['blockedURI'].startswith('https://apis.google.com/') for v in data['violations'])
            if name.startswith('positive_control'):
                assert data.get('gapiScriptAdmitted') is True and not blocked
            else:
                assert blocked and data['popupError'] is not None
                assert not data.get('gapiScriptAdmitted', False)
            results.append({
                'environment_policy': name,
                'source': sources.get(name, 'test-only control; no repository change'),
                'policy': policy,
                'response_status': response.status,
                'actual_sdk_result': data,
                'gapi_blocked_by_browser_csp': blocked,
                'external_requests_intercepted': external_requests,
                'console_errors': console_errors,
            })
            context.close()
        browser.close()
finally:
    server.shutdown()
    server.server_close()

report = {
    'backend_sha': SHA,
    'frontend_sha': '3bf4cc664485e9dd58732f770bfc4c3a6b5bf01b',
    'firebase_version': '12.16.0',
    'browser_version': browser_version,
    'execution': 'Real local Chromium and exact installed Firebase SDK; all external network intercepted; no hosted or real OAuth claim.',
    'cases': results,
    'production_policies_block_existing_google_popup': all(x['gapi_blocked_by_browser_csp'] for x in results[:3]),
    'positive_control_script_admitted': results[-1]['actual_sdk_result'].get('gapiScriptAdmitted') is True,
}
(OUT / 'csp_browser_result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report, indent=2))
