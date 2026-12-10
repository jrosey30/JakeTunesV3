# iPod fixtures

`core/tests/fixtures/devices/<ipod>/` holds, for each of the six iPods that synced on 2026-12-09:

- `iTunesDB.gz`: a made-up song list with that iPod's layout: the same kinds of records and header sizes, the same number of songs, albums and playlists, and playlists of the same sizes. Every name, file path, id, date, length and size is invented, the order is shuffled, and play counts and ratings are 0. What is left of the real list: its counts, which songs share an album or an artist, which names are in which script and begin with "The", each song's file kind, and its bit rate to the nearest 64.
- `PlayCounts.gz`: a made-up Play Counts file with the real one's header, row size and row count.
- `expected.json`: what `core/tests/test_device_baselines.py` pins.

This repository is public. The real files never go in it, and neither does anything that says what Jake owns or plays.

These are Mac-side records of a layout. They do not show sound, covers or menus, and they are not a recording of what any iPod held.

Run every Python iPod test: `tools/ipod-fixtures/run-python-tests.sh` (needs Pillow).

After a deliberate writer change: `python3 core/tests/test_device_baselines.py --update`, and review the `expected.json` diff in the same pull request.

## The hash58 vectors

`core/tests/fixtures/hash58-vectors.json` holds reference answers for the signature an iPod classic wants in its song list (Brief 270, package D). Every key and hash in it was printed by libgpod's own `itdb_hash58.c`, compiled unchanged; its `about` block says how. The GUIDs and buffers are made up. `core/tests/test_ipod_hash58.py` holds `core/ipod_hash58.py` to them. Matching libgpod is all it shows: whether a classic takes the result is for a real classic to say.

## Making a fixture again

From the newest archive under the app's `ipod-plays-archive` for that iPod, with the real files kept outside the repository:

    python3 tools/ipod-fixtures/make_fixture.py <ipod> <real iTunesDB> <real Play Counts> <out dir> <salt file>
    python3 tools/ipod-fixtures/verify_fixture.py <ipod> <real iTunesDB> <real Play Counts> <out dir>

The salt file is 32 or more random bytes kept with the real files, never in the repository. It decides the shuffle and the made-up ids, so the order of the real list can't be worked back from the script. With another salt the fixtures come out different; then run `--update` as well.

`verify_fixture.py` compares the result with the real files and prints counts only. It must end with `0 failed` for every iPod before a fixture is copied in, committed or pushed. It fails if a real name, file name, id, date, length, size or play row survives, if a real value is left in any field that isn't one of the format's own constants, or if the layout is not the real one.
