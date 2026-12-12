# Contributing to Home Cards

Thank you for helping. Home Cards has one maintainer, so a clear report goes a long way.

## Reporting a problem

Open an [issue](https://github.com/ttangents/obsidian-home-cards/issues) and include:

- your Home Cards and Obsidian versions, and whether you use desktop or mobile;
- what you did, what you expected, and what happened instead;
- the section, page or base settings involved, if any. Leave out anything private from your notes.

## Asking for a feature

Open an issue that describes what you want to do and why. A description of the task you are trying to finish helps more than a proposed design.

## Changing the code

Talk about the change in an issue before you open a pull request, so that work is not wasted on something that cannot be merged. Then:

1. Follow [Build it yourself](README.md#build-it-yourself) in the README to set up and learn how the code is organised.
2. Add or update a test that fails without your change.
3. Make sure `npm run build` and `npm test` pass with no warnings.
4. Keep Home Cards private: it makes no network requests, and it never changes a note unless the reader asks it to.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
