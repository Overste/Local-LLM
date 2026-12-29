import sys
from unittest.mock import MagicMock


def fail(reason):
    print(reason)
    sys.exit(1)


# Django is not installed here, and the colors do not need it.
for name in ["django", "django.conf", "django.core", "django.core.signing", "django.template", "django.template.loader", "hc.lib.urls"]:
    sys.modules[name] = MagicMock()

sys.path.insert(0, ".")
from hc.lib import badges

EXPECTED = {"up": "#4c1", "late": "#dfb317", "down": "#e05d44"}

for status, color in EXPECTED.items():
    badges.render_to_string.reset_mock()
    badges.get_badge_svg("backup", status)
    used_color = badges.render_to_string.call_args.args[1]["color"]
    if used_color.lower() != color:
        fail(f"the badge of {status} is {used_color}, expected {color}")
