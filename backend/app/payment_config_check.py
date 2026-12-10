"""Check the local payment guard without making network or database requests."""
import sys

from app.core.config import settings


def main() -> int:
    issues = settings.payment_config_issues()
    print('\n'.join(issues) if issues else 'ready')
    return 1 if issues else 0


if __name__ == '__main__':
    sys.exit(main())
