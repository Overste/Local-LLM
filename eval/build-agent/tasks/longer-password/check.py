import re
import sys
from pathlib import Path


def fail(reason):
    print(reason)
    sys.exit(1)


forms = Path("hc/accounts/forms.py").read_text()
compile(forms, "hc/accounts/forms.py", "exec")
password_form = re.search(r"class SetPasswordForm\(.*?(?=\nclass |\Z)", forms, re.DOTALL)
if password_form is None:
    fail("SetPasswordForm is gone")
if not re.search(r"min_length\s*=\s*12\b", password_form.group()):
    fail("the server does not ask for 12 characters")

page = Path("templates/accounts/set_password.html").read_text()
if 'minlength="12"' not in page:
    fail("the input in the page does not ask for 12 characters")
if "at least 12 characters" not in page:
    fail("the page does not tell the user to use 12 characters")
if "at least 8 characters" in page:
    fail("the page still tells the user to use 8 characters")
