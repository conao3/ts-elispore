.PHONY: audit
audit:
	lake -d checker/audit build --wfail
