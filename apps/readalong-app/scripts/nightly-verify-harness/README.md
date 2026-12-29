# Nightly updater: local test server (unused)

`pnpm verify:nightly` serves made-up nightly and stable update manifests, plus a
small test artifact, on http://127.0.0.1:8788. The artifact is signed with a
throwaway key whose private half was discarded.

Readalong no longer has an in-app updater. The manifest address and public key
constants, the update check, the `verify_update_signature` command and their
tests were all removed, so nothing in the app reads this server and there is
nothing left for it to verify. It would only be useful again if an updater came
back; until then the folder and the `verify:nightly` script can be deleted.
