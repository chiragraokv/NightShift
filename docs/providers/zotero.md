# Zotero adapter facts

`src/settings.ts` validates a key against `/keys/current` and stores the discovered `userID`. `src/services.ts` calls the Web API with `Zotero-API-Key` and `Zotero-API-Version: 3`. It searches top-level items using `q`; legacy collection fetching and optional attachment full text are also implemented.

The official Web API v3 documentation confirms HTTPS, key authentication via header, and user/group library paths at https://www.zotero.org/support/dev/web_api/v3/basics .

UNVERIFIED: live private-library access and key permissions were not tested because no key was supplied.
