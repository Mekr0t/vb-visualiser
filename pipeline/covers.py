"""Cover art: the picture embedded in the file, else a search by title and artist.

A wrong cover is worse than none, so anything doubtful is rejected. Everything
in a response is untrusted. Only the title and artist are sent (to Apple and
Deezer); the audio stays local. Found artwork is normally copyrighted.
"""
import json
import re
import time
from urllib.parse import urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .lrclib import _FEATURING, _OTHER_ARTISTS, DURATION_TOLERANCE, USER_AGENT, normalise, tidy
from .media import run

ITUNES_URL = 'https://itunes.apple.com/search'
DEEZER_URL = 'https://api.deezer.com/search'
API_HOSTS = ('itunes.apple.com', 'api.deezer.com')
IMAGE_HOSTS = ('.mzstatic.com', '.dzcdn.net')   # leading dot: subdomains only
TIMEOUT = 10                  # per network operation
DEADLINE = 30                 # per download, against a server that trickles
MAX_JSON, MAX_IMAGE = 2_000_000, 10_000_000
MIN_SIDE, MAX_SIDE = 500, 6000

# Another version of a song. One of these in the track or release name, more
# often than in the title asked for, means it is not that recording.
_VERSIONS = [re.compile(r'\b(?:' + word + r')\b') for word in (
    r'remix(?:es|ed)?', 'mix', 'edit', 'live', 'instrumentals?', 'spe?e?d up', 'slowed',
    'reverb', 'nightcore', 'cover(?:s|ed)?', 'karaoke', 'acoustic', 'a ?cappella', 'demo',
    'tribute', 're ?recorded', 'orchestral', 'piano', 'lullaby', '8d', 'rework', 'vip', 'unplugged')]
_CREDITS = re.compile(r'\s*[,;&/]\s*|\s+(?:feat\.?|ft\.?|featuring|x)\s+', re.IGNORECASE)
_KIND = re.compile(r'\s+-\s+(single|ep)$', re.IGNORECASE)
_COMPILATION = re.compile(r"\b(?:various|hits|compilation|greatest|best of|now that s what|"
                          r'collection|anthology|playlist)\b')


def _allowed(url, hosts):
    """https, default port, no user info, and one of the hosts."""
    parts = urlparse(url)
    host = parts.netloc.lower()
    return parts.scheme == 'https' and re.fullmatch(r'[a-z0-9.-]+', host) is not None and \
        any(host.endswith(name) if name.startswith('.') else host == name for name in hosts)


class _Redirects(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        if not _allowed(new_url, API_HOSTS + IMAGE_HOSTS):
            raise ValueError('Redirect to an unexpected address')
        return super().redirect_request(request, fp, code, message, headers, new_url)


urlopen = build_opener(_Redirects).open


def _fetch(url, hosts, limit):
    if not _allowed(url, hosts):
        raise ValueError('Unexpected address')
    deadline = time.monotonic() + DEADLINE
    body = bytearray()
    with urlopen(Request(url, headers={'User-Agent': USER_AGENT}), timeout=TIMEOUT) as response:
        if not _allowed(response.geturl(), hosts):
            raise ValueError('Redirect to an unexpected address')
        read = getattr(response, 'read1', response.read)
        while chunk := read(65536):
            body += chunk
            if len(body) > limit:
                raise ValueError('Response is too large')
            if time.monotonic() > deadline:
                raise ValueError('Download took too long')
    return bytes(body)


def _query(url, params, key):
    data = json.loads(_fetch(f'{url}?{urlencode(params)}', API_HOSTS, MAX_JSON).decode('utf-8'))
    if not isinstance(data, dict) or not isinstance(data.get(key), list):
        raise ValueError('Unexpected response')
    return [item for item in data[key][:50] if isinstance(item, dict)]


# ---------------- candidates ----------------

def itunes(title, artist):
    found = []
    for item in _query(ITUNES_URL, {'term': f'{artist} {tidy(title)}', 'entity': 'song', 'limit': 25},
                       'results'):
        art = item.get('artworkUrl100')
        large = re.sub(r'/100x100bb\.(jpg|png)$', r'/1200x1200bb.\1', art) if isinstance(art, str) else art
        millis = item.get('trackTimeMillis')
        found.append({'title': item.get('trackName'), 'artist': item.get('artistName'),
                      'release': item.get('collectionName'), 'url': large if large != art else None,
                      'duration': millis / 1000 if type(millis) in (int, float) else None,
                      'various': normalise(str(item.get('collectionArtistName', ''))) == 'various artists'})
    return found


def deezer(title, artist):
    quoted = [value.replace('"', ' ') for value in (artist, tidy(title))]
    found = []
    for item in _query(DEEZER_URL, {'q': 'artist:"{}" track:"{}"'.format(*quoted)}, 'data'):
        album, by = item.get('album'), item.get('artist')
        album, by = album if isinstance(album, dict) else {}, by if isinstance(by, dict) else {}
        art = album.get('cover_xl')
        # An empty image id is Deezer's grey placeholder.
        if not isinstance(art, str) or '/cover//' in art:
            art = None
        found.append({'title': item.get('title'), 'artist': by.get('name'), 'release': album.get('title'),
                      'url': art, 'duration': item.get('duration'), 'various': False})
    return found


SOURCES = (('itunes', itunes), ('deezer', deezer))


def _credited(by, artist):
    """Is the artist asked for one of those credited?"""
    if normalise(by) == normalise(artist):
        return True
    credits = {normalise(part) for part in _CREDITS.split(by)}
    wanted = _FEATURING.sub('', artist)
    if normalise(wanted) in credits:
        return True
    parts = {normalise(part) for part in _CREDITS.split(wanted)}
    # Several names asked for: all must be credited, or "Earth" would pass for "Earth, Wind & Fire".
    return bool(_OTHER_ARTISTS.search(wanted)) and parts <= credits


def mismatch(candidate, title, artist, duration):
    """Why this release's cover must not be used, or None."""
    name, by, release, url, length = (candidate.get(key) for key in (
        'title', 'artist', 'release', 'url', 'duration'))
    wanted = normalise(tidy(title))
    if not isinstance(name, str) or not wanted or normalise(tidy(name)) != wanted:
        return 'title differs'
    if not isinstance(by, str) or not normalise(artist) or not _credited(by, artist):
        return 'artist differs'
    if type(length) not in (int, float) or not abs(length - duration) <= DURATION_TOLERANCE:
        return 'duration differs'
    if not isinstance(release, str) or not isinstance(url, str):
        return 'no artwork'
    asked = normalise(title)
    for pattern in _VERSIONS:
        allowed = len(pattern.findall(asked))
        if any(len(pattern.findall(normalise(text))) > allowed for text in (name, release)):
            return 'another version'
    return None


def rank(candidate, title, duration):
    """Sort key: the release named like the track (the single), albums, compilations."""
    release = candidate['release']
    kind = _KIND.search(release)
    named = normalise(tidy(_KIND.sub('', release))) == normalise(tidy(title))
    compilation = candidate['various'] or _COMPILATION.search(normalise(release)) is not None
    tier = 2 if compilation else 0 if named else 1
    single = bool(kind) and kind[1].lower() == 'single'
    return (tier, not single, abs(candidate['duration'] - duration), release, candidate['url'])


# ---------------- images ----------------

def dimensions(data):
    """(width, height) from a PNG or JPEG header; ValueError for anything else."""
    if data.startswith(b'\x89PNG\r\n\x1a\n') and data[12:16] == b'IHDR':
        return int.from_bytes(data[16:20], 'big'), int.from_bytes(data[20:24], 'big')
    if data.startswith(b'\xff\xd8\xff'):
        at = 2
        while at + 9 <= len(data) and data[at] == 0xFF:
            marker = data[at+1]
            if marker == 0xFF:      # fill byte
                at += 1
                continue
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                return int.from_bytes(data[at+7:at+9], 'big'), int.from_bytes(data[at+5:at+7], 'big')
            at += 2 if 0xD0 <= marker <= 0xD9 or marker == 0x01 else \
                2 + int.from_bytes(data[at+2:at+4], 'big')
    raise ValueError('Not a JPEG or PNG image')


def download(url, folder):
    """Saves a checked image as folder/cover.jpg or cover.png."""
    data = _fetch(url, IMAGE_HOSTS, MAX_IMAGE)
    width, height = dimensions(data)
    if not (MIN_SIDE <= min(width, height) and max(width, height) <= MAX_SIDE):
        raise ValueError(f'Image is {width}x{height}')
    path = folder / ('cover.png' if data.startswith(b'\x89PNG') else 'cover.jpg')
    path.write_bytes(data)
    try:    # A good header on a broken body would fail the whole run in the browser.
        run(['-v', 'error', '-xerror', '-err_detect', 'explode', '-i', path, '-f', 'null', '-'], timeout=30)
    except Exception:
        path.unlink()
        raise ValueError('Image cannot be decoded') from None
    return path


def embedded(song, folder):
    """(does the file carry a picture, that picture saved as cover.jpg or None)."""
    try:
        log = run(['-i', song, '-f', 'ffmetadata', 'pipe:1'], timeout=60).stderr.decode(errors='replace')
    except Exception:
        return False, None
    stream = re.search(r'(?m)^\s*Stream #0:(\d+).*: Video: .*\(attached pic\)', log)
    if not stream:
        return False, None
    path = folder / 'cover.jpg'
    try:
        run(['-y', '-v', 'error', '-i', song, '-map', f'0:{stream[1]}', '-frames:v', '1',
             '-vf', "scale='min(1600,iw)':-2", '-q:v', '2', path], timeout=60)
    except Exception:
        path.unlink(missing_ok=True)
        return True, None
    return True, path


def lookup(title, artist, duration, folder):
    """(saved path or None, {source, title, artist, release, url, skipped}). Never raises."""
    info = dict.fromkeys(('source', 'title', 'artist', 'release', 'url', 'skipped'))
    reasons = []
    for source, search in SOURCES:
        try:
            found = search(title, artist)
            why = [mismatch(candidate, title, artist, duration) for candidate in found]
            matches = [candidate for candidate, reason in zip(found, why) if not reason]
            if not matches:
                rejected = ', '.join(f'{why.count(r)} {r}' for r in sorted(set(filter(None, why))))
                reasons.append(f"{source}: no match ({rejected or 'no results'})")
                continue
            best = min(matches, key=lambda c: rank(c, title, duration))
            path = download(best['url'], folder)
        except Exception as error:
            reasons.append(f'{source}: {type(error).__name__}: {error}')
            continue
        info.update(source=source, **{key: best[key] for key in ('title', 'artist', 'release', 'url')})
        return path, info
    info['skipped'] = '; '.join(reasons)
    return None, info
