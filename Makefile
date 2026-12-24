.PHONY: audit verify-sources
audit:
	lake -d checker/audit build --wfail

verify-sources:
	checker/tools/checkout-sources.sh public/checks.json checker/target/sources
	python3 checker/tools/verify-sources.py public/checks.json checker/target/sources/melpa checker/target/sources/melpazoid checker/target/sources/emacs
