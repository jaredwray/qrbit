# Contributing to Qrbit

Thank you for helping improve Qrbit. A small example that shows the problem helps us test a fix.

Anyone can open an issue. Only maintainers and trusted collaborators can open pull requests.
[Read why Jared changed how he accepts open source contributions](https://jaredwray.com/blog/open-source-contributions).

## How to Contribute

Report suspected vulnerabilities privately. Follow the [security policy](SECURITY.md).

For everything else, [search existing issues](https://github.com/jaredwray/qrbit/issues) first.
If someone already reported the problem, add your findings there.
Otherwise, [open an issue](https://github.com/jaredwray/qrbit/issues/new/choose).

- **Report a bug.** Give the package and runtime versions. Include the smallest example or steps that reproduce the problem. Tell us what you expected and what happened. Include the platform, output format, and QR code options. Use sample data that you can share.
- **Request a feature.** Describe your goal, what you tried, and where the current behavior falls short. Show the result you need.
- **Improve the documentation.** Link to the page or section. Suggest a correction.
- **Share a diagnosis.** Add a possible cause or a test that fails. You do not need to prepare a patch.
- **Verify a fix.** Run the example again. Tell us which version you tested and what happened.

Remove credentials and private data from all examples and logs.

We credit contributors in issues, pull requests, and release notes. We usually release fixes and features once a month.

## Pull Requests for Collaborators

1. Create a branch for the change.
2. Run `pnpm i && pnpm test`.
3. For a bug fix, check that the test fails before the fix and passes afterward.
4. Open a pull request. Link the relevant issue. Explain the change and how you verified it.
5. Address review feedback. Resolve conflicts. Make sure all required checks pass before merge.

# Development Environment

You will need `rust` and `nodejs` installed on your machine.

# Maintenance and Updates

Qrbit uses Typescript / Nodejs and Rust so to do maintenance you will need to look at both:

- Typescript / Nodejs - Use `pnpm outdated` to see what modules to upgrade.
- Rust - run `rustup upgrade` to get latest and then `cargo install cargo-outdated` then `cargo outdated --root-deps-only`

# Code of Conduct

Please follow our [Code of Conduct](CODE_OF_CONDUCT.md) in all project discussions.
