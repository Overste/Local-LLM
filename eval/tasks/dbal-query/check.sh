# shellcheck shell=sh source=../../check-lib.sh disable=SC2016
. ../check-lib.sh

file=src/Repository/OrganisationRepository.php
require_valid_php "$file"
only_changed "$file"
require_text "$file" 'function getOrganisationByEdmoCode\(string \$edmoCode\): \?array'

# Only the new method counts: the existing one already has the right style.
method=/tmp/new-method.txt
sed -n '/function getOrganisationByEdmoCode/,/^    }/p' "$file" >"$method"
require_text "$method" 'createQueryBuilder\(\)'
require_text "$method" 'org\.uuid'
require_text "$method" 'c\.name AS country_name'
require_text "$method" 'self::ORGANISATIONS_TABLE'
require_text "$method" 'CountryRepository::COUNTRY_TABLE'
require_text "$method" 'org\.country = c\.n_code'
require_text "$method" 'org\.edmo_code = :[a-zA-Z_]+'
require_text "$method" 'setParameter\('
require_text "$method" 'fetchAssociative\(\) \?: null'
forbid_text "$method" "select\('\*'|SELECT \*"
forbid_text "$method" '\. *\$edmoCode'
