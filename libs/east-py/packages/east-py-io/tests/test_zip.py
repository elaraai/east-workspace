#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""ZIP compress and decompress store, refuse and word what east-node-io does.

The archives these decompress are written here, a byte at a time, so that an
entry's name is kept exactly as given (``zipfile`` would read ``\\`` as ``/``
on Windows) and its flags and CRC-32 are what a test says. The exported
suites (east-node-io's ``zip.spec.ts``) run the same refusals against
archives fflate wrote.
"""

import io
import struct
import zipfile
import zlib
from dataclasses import dataclass

import pytest
from east import coerce_to, equal_for, none, some
from east.types.values import EastBlob

from east_py_io.compression import ZipEntriesType, ZipExtractedType, ZipOptionsType
from east_py_io.compression.zip_impl import zip_compress, zip_decompress


@dataclass
class Entry:
    name: str
    data: bytes
    method: int = 0
    """The compression method recorded: stored, unless a test says otherwise."""
    encrypted: bool = False
    """Whether the central directory marks the entry encrypted."""


def archive(*entries: Entry) -> bytes:
    """A ZIP archive of ``entries``, stored, in the order given."""
    local = b""
    central = b""
    for entry in entries:
        name = entry.name.encode()
        crc = zlib.crc32(entry.data)
        flags = 0x800  # the name is UTF-8
        offset = len(local)
        local += (
            struct.pack(
                "<IHHHHHIIIHH",
                0x04034B50,
                20,
                flags,
                entry.method,
                0,
                0x21,
                crc,
                len(entry.data),
                len(entry.data),
                len(name),
                0,
            )
            + name
            + entry.data
        )
        central += (
            struct.pack(
                "<IHHHHHHIIIHHHHHII",
                0x02014B50,
                20,
                20,
                flags | int(entry.encrypted),
                entry.method,
                0,
                0x21,
                crc,
                len(entry.data),
                len(entry.data),
                len(name),
                0,
                0,
                0,
                0,
                0,
                offset,
            )
            + name
        )
    end = struct.pack(
        "<IHHHHIIH", 0x06054B50, 0, 0, len(entries), len(entries), len(central), len(local), 0
    )
    return local + central + end


def named(*names: str) -> bytes:
    """An archive with an entry of each name, holding ``contents of <name>``."""
    return archive(*(Entry(name, f"contents of {name}".encode()) for name in names))


def corrupted() -> bytes:
    """A stored entry whose bytes are changed after its CRC-32 was taken."""
    zip_data = bytearray(archive(Entry("data.txt", b"hello world")))
    at = zip_data.index(b"hello world")
    zip_data[at] ^= 1
    return bytes(zip_data)


def decompress(zip_data: bytes):
    return zip_decompress(EastBlob(zip_data))


def refusal(zip_data: bytes) -> str:
    with pytest.raises(Exception) as raised:
        decompress(zip_data)
    return str(raised.value)


extracted = equal_for(ZipExtractedType)


def expect(*pairs: tuple[str, bytes]):
    return coerce_to({name: EastBlob(data) for name, data in pairs}, ZipExtractedType)


# Each name east-node-io refuses, and why, as its decompress words it
OUTSIDE = [
    ("../evil.txt", "climbs out with .."),
    ("dir/../../evil.txt", "climbs out with .."),
    ("..\\evil.txt", "climbs out with .."),
    ("a\\..\\..\\evil.txt", "climbs out with .."),
    ("a//../../evil.txt", "climbs out with .."),
    ("./../evil.txt", "climbs out with .."),
    ("/etc/evil.txt", "is absolute"),
    ("\\evil.txt", "is absolute"),
    ("C:\\evil.txt", "is absolute"),
    ("C:evil.txt", "is absolute"),
    ("z:/evil.txt", "is absolute"),
]

# Each name east-node-io extracts, as it is stored
INSIDE = [
    "dir/../inside.txt",
    "a//../inside.txt",
    "./inside.txt",
    "a/./../inside.txt",
    "a/b/../../inside.txt",
    "..dir/inside.txt",
    "1:inside.txt",
]


@pytest.mark.parametrize(("name", "why"), OUTSIDE)
def test_refuses_an_archive_with_an_entry_outside_it(name, why):
    assert (
        refusal(named("ok.txt", name))
        == f'ZIP entry "{name}" is outside the archive: its name {why}'
    )


@pytest.mark.parametrize("name", INSIDE)
def test_extracts_an_entry_whose_name_stays_inside_the_archive_as_it_is_stored(name):
    assert extracted(decompress(named(name)), expect((name, f"contents of {name}".encode())))


def test_omits_directories_whichever_separator_ends_them():
    zip_data = archive(Entry("dir/", b""), Entry("dir\\", b""), Entry("dir/a.txt", b"a"))
    assert extracted(decompress(zip_data), expect(("dir/a.txt", b"a")))


def test_refuses_an_archive_whose_entry_does_not_match_its_crc():
    assert refusal(corrupted()) == 'ZIP entry "data.txt" is corrupted: its CRC-32 does not match'


def test_checks_every_name_before_any_entry_s_crc():
    zip_data = bytearray(archive(Entry("data.txt", b"hello world"), Entry("../evil.txt", b"x")))
    zip_data[zip_data.index(b"hello world")] ^= 1
    assert (
        refusal(bytes(zip_data))
        == 'ZIP entry "../evil.txt" is outside the archive: its name climbs out with ..'
    )


def test_keeps_the_last_entry_of_a_name_and_checks_its_crc():
    zip_data = bytearray(archive(Entry("a.txt", b"first"), Entry("a.txt", b"second")))
    zip_data[zip_data.index(b"first")] ^= 1
    assert extracted(decompress(bytes(zip_data)), expect(("a.txt", b"second")))


def test_refuses_an_archive_with_an_encrypted_entry():
    assert (
        refusal(archive(Entry("secret.txt", b"hello", encrypted=True)))
        == 'ZIP entry "secret.txt" is encrypted'
    )


def test_omits_an_encrypted_directory_rather_than_refusing_it():
    zip_data = archive(Entry("dir/", b"", encrypted=True), Entry("a.txt", b"a"))
    assert extracted(decompress(zip_data), expect(("a.txt", b"a")))


def test_refuses_an_entry_compressed_other_than_stored_or_deflated():
    assert (
        refusal(archive(Entry("a.txt", b"a", method=14)))
        == "ZIP decompression failed: unknown compression type 14"
    )


def test_refuses_what_is_not_an_archive_with_the_decompress_prefix():
    assert refusal(b"not an archive").startswith("ZIP decompression failed: ")


def compress(entries: list[tuple[str, bytes]], level=none) -> bytes:
    return bytes(
        zip_compress(
            coerce_to(
                [{"name": name, "data": EastBlob(data)} for name, data in entries], ZipEntriesType
            ),
            coerce_to({"level": level}, ZipOptionsType),
        )
    )


def stored(zip_data: bytes) -> list[zipfile.ZipInfo]:
    with zipfile.ZipFile(io.BytesIO(zip_data)) as zf:
        return zf.infolist()


def test_stores_each_name_as_a_relative_path():
    zip_data = compress(
        [
            ("a\\b.txt", b"1"),
            ("/abs.txt", b"2"),
            ("../up.txt", b"3"),
            ("./here.txt", b"4"),
            ("x/../y.txt", b"5"),
            ("dir\\", b""),
        ]
    )
    assert sorted(info.orig_filename for info in stored(zip_data)) == [
        "a/b.txt",
        "abs.txt",
        "dir/",
        "here.txt",
        "up.txt",
        "y.txt",
    ]


def test_a_later_entry_of_a_name_replaces_an_earlier_one():
    zip_data = compress([("a.txt", b"first"), ("b.txt", b"b"), ("./a.txt", b"second")])
    assert [info.orig_filename for info in stored(zip_data)] == ["a.txt", "b.txt"]
    assert extracted(decompress(zip_data), expect(("a.txt", b"second"), ("b.txt", b"b")))


def test_stores_entries_in_the_order_of_their_names_compared_without_case():
    zip_data = compress([("c.txt", b""), ("B.txt", b""), ("a.txt", b"")])
    assert [info.orig_filename for info in stored(zip_data)] == ["a.txt", "B.txt", "c.txt"]


def test_stores_files_and_directories_with_unix_permissions():
    infos = {
        info.orig_filename: info for info in stored(compress([("dir/", b""), ("dir/a.txt", b"a")]))
    }
    assert [info.create_system for info in infos.values()] == [3, 3]
    assert infos["dir/a.txt"].external_attr == 0o100644 << 16
    assert infos["dir/"].external_attr == (0o040755 << 16) | 0x10


@pytest.mark.parametrize("level", [some(0), some(9), none])
def test_round_trips_at_every_level(level):
    zip_data = compress([("a.txt", b"hello " * 100)], level)
    assert extracted(decompress(zip_data), expect(("a.txt", b"hello " * 100)))


def test_refuses_a_level_outside_0_to_9_as_east_node_io_words_it():
    with pytest.raises(Exception) as raised:
        compress([("a.txt", b"a")], some(10))
    assert str(raised.value) == "Invalid compression level: 10. Must be 0-9."


def test_refuses_an_empty_name_as_east_node_io_words_it():
    with pytest.raises(Exception) as raised:
        compress([("", b"a")])
    assert str(raised.value) == "File name cannot be empty"
