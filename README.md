# getitright

A small integrity-first repository for maintaining a curated set of verified facts.

## What it does

- Stores verified facts in `data/facts.json`.
- Validates structure and citation safety with `scripts/validator.js`.
- Runs the same validation in CI on every pull request.

## Requirements

- Node.js 18 or newer.

## Usage

Install dependencies if you want a lockfile-managed workflow later, then run:

```bash
npm test
```

## Fact format

Each fact should be an object with:

- `id`: unique string identifier
- `statement`: short factual statement
- `citations`: array of citation objects

Each citation should include:

- `title`: readable source title
- `url`: `http` or `https` URL
- `note`: optional supporting note

## Contribution guidelines

- Add only facts you can source directly.
- Prefer primary or academically credible sources.
- Keep statements concise and specific.
- Use clean citation metadata with safe URLs only.
- Avoid duplicate facts or duplicate identifiers.
- If a fact cannot be cited clearly, do not add it yet.

## Validation

Run the validator locally before opening a pull request:

```bash
npm run validate
```
