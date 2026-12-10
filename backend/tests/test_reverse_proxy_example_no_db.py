from pathlib import Path
import re


CONFIG = Path(__file__).resolve().parents[1] / 'infra' / 'nginx.conf.example'


def test_proxy_example_defines_security_boundaries():
    assert CONFIG.exists(), 'Reverse proxy example is missing'
    text = CONFIG.read_text()
    for directive in (
        'client_max_body_size 11m;',
        'ssl_protocols TLSv1.2 TLSv1.3;',
        'proxy_set_header Authorization $http_authorization;',
        'proxy_set_header X-Forwarded-For $remote_addr;',
        'proxy_set_header X-Forwarded-Proto https;',
        'proxy_pass http://127.0.0.1:8000;',
        'limit_req zone=per_ip',
        'limit_conn per_ip_conn',
    ):
        assert directive in text
    assert not re.search(r'set_real_ip_from\s+0\.0\.0\.0/0', text)
