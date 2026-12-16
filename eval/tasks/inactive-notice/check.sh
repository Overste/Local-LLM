# shellcheck shell=sh source=../../check-lib.sh
. ../check-lib.sh

repository=src/Repository/OrganisationRepository.php
controller=src/Controller/OrganisationController.php
template=templates/organisation/show.html.twig
require_valid_php "$repository"
require_valid_php "$controller"
only_changed "$repository" "$controller" "$template"
require_text "$repository" 'org\.is_active'
forbid_text "$repository" "select\('\*'|SELECT \*"
require_text "$template" 'This organisation is no longer active\.'

# The choice may sit in the template, or in the controller with a variable for
# the template.
if ! grep -Eq '\{%-? *if [^%]*is_active' "$template" && ! grep -q 'is_active' "$controller"; then
  fail "neither the template nor the controller chooses on is_active"
fi

# An active organisation still gets its form, with its own address.
require_text "$template" "include\('organisation/contact-form\.html\.twig', *\{ *email: *organisation\.email *\}\)"
require_text "$template" '\{\{ organisation\.country_name \}\}'
