#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""HTTP fetch platform functions for East.

Provides HTTP request operations for East programs running in Python.
The ``*_impl`` functions are plain Python callables taking and returning East
values - import them directly from a project's own ``@platform_function`` to
reuse the implementations without an IR round-trip. The East type definitions
are re-exported here for building inputs with ``coerce_to`` and validating
outputs.
"""

import urllib.error
import urllib.parse
import urllib.request
from typing import IO, Any, TypedDict, cast

from east.runtime.platform import platform_function, platform_functions
from east.types.types import (
    BlobType,
    BooleanType,
    DictType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
)
from east.types.values import EastBlob, EastDict, EastStruct, EastVariant


class HttpMethodVariant(TypedDict):
    """HTTP method variant structure."""

    type: str  # "GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"
    value: None


class OptionStringVariant(TypedDict):
    """Option variant structure for optional string."""

    type: str  # "some" or "none"
    value: str | None


class FetchRequestConfig(TypedDict):
    """HTTP request configuration structure."""

    url: str
    method: EastVariant[HttpMethodVariant]
    headers: EastDict
    body: EastVariant[OptionStringVariant]


class FetchResponse(TypedDict):
    """HTTP response structure."""

    status: int
    statusText: str
    headers: EastDict
    body: str
    ok: bool


# ============================================================================
# Type Definitions for Fetch
# ============================================================================

FetchMethodType = VariantType(
    [
        ("GET", NullType),
        ("POST", NullType),
        ("PUT", NullType),
        ("DELETE", NullType),
        ("PATCH", NullType),
        ("HEAD", NullType),
        ("OPTIONS", NullType),
    ]
)
"""HTTP method selector.

Cases: ``GET``, ``POST``, ``PUT``, ``DELETE``, ``PATCH``, ``HEAD``,
``OPTIONS``.
"""

FetchRequestConfigType = StructType(
    [
        ("url", StringType),
        ("method", FetchMethodType),
        ("headers", DictType(StringType, StringType)),
        ("body", OptionType(StringType)),
    ]
)
"""HTTP request configuration for ``fetch_request``.

Fields: ``url`` (``String``), ``method`` (``FetchMethodType``),
``headers`` (``Dict<String, String>``), ``body``
(``Option<String>`` - request body; ``none`` for bodyless methods).
"""

FetchResponseType = StructType(
    [
        ("status", IntegerType),
        ("statusText", StringType),
        ("headers", DictType(StringType, StringType)),
        ("body", StringType),
        ("ok", BooleanType),
    ]
)
"""HTTP response returned by ``fetch_request``.

Fields: ``status`` (``Integer`` - HTTP status code), ``statusText``
(``String`` - reason phrase), ``headers`` (``Dict<String, String>`` -
lowercase-normalised response headers), ``body`` (``String`` - UTF-8
decoded response body), ``ok`` (``Boolean`` - ``True`` when
200 <= status < 300).
"""


# ============================================================================
# What the TypeScript runtime's fetch fetches: http, https and data
# ============================================================================


def _request(action: str, url: str, **kwargs: Any) -> urllib.request.Request:
    """The request for ``url``, refused unless its scheme is http, https or data.

    urllib would read a ``file:`` or ``ftp:`` URL as well; the TypeScript
    runtime's fetch reads http, https and ``data:`` URLs alone, and so does
    this one. The refusal is a ``URLError``, as for any URL urllib cannot
    fetch, worded as the TypeScript runtime words a failed fetch
    (``Failed to fetch <url>: ...``).

    Args:
        action: How the failure begins: ``Failed to fetch`` or ``Failed to
            post to``.
        url: The URL to request.
        **kwargs: The rest of ``urllib.request.Request``'s arguments.

    Raises:
        urllib.error.URLError: The URL's scheme is not http, https or data.
        ValueError: ``url`` has no scheme at all (urllib's own refusal).
    """
    request = urllib.request.Request(url, **kwargs)
    if request.type not in ("http", "https", "data"):
        raise urllib.error.URLError(
            f"{action} {url}: only http, https and data URLs are fetched, not {request.type}"
        )
    return request


def _answer(request: urllib.request.Request, response: Any) -> tuple[int, str, dict[str, str]]:
    """A response's status, reason and headers, the headers' names in lower case.

    urllib answers a ``data:`` URL with no status, no reason and a
    ``Content-length`` header as well; the TypeScript runtime's fetch answers
    it with 200 ``OK`` and its media type alone, and so does this.
    """
    if request.type == "data":
        return 200, "OK", {"content-type": response.headers["Content-type"]}
    return response.status, response.msg, {k.lower(): v for k, v in dict(response.headers).items()}


# The headers meant for the origin a request names alone, as urllib keeps their
# names: a redirect to another origin is followed without them
_ORIGIN_HEADERS = ("Authorization", "Proxy-authorization", "Cookie", "Host")


def _origin(url: str) -> tuple[str, str | None, int | None]:
    """A URL's origin: its scheme, host and port (its scheme's own where it names none)."""
    parts = urllib.parse.urlsplit(url)
    scheme = parts.scheme.lower()
    port = parts.port if parts.port is not None else {"http": 80, "https": 443}.get(scheme)
    return scheme, parts.hostname, port


class _HttpRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follows a redirect as the TypeScript runtime's fetch does.

    Only to an http or https URL: urllib would follow one to ftp, and answers
    one to another scheme with an ``HTTPError``, which ``fetch_request`` would
    take for a response; any redirect elsewhere than http or https is refused
    here, with a ``URLError``. And to another origin without the
    ``Authorization``, ``Proxy-Authorization``, ``Cookie`` and ``Host``
    headers, which urllib would send on.
    """

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: IO[bytes],
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected is not None and _origin(redirected.full_url) != _origin(req.full_url):
            for name in _ORIGIN_HEADERS:
                redirected.remove_header(name)
        return redirected

    def http_error_302(
        self, req: urllib.request.Request, fp: IO[bytes], code: int, msg: str, headers: Any
    ) -> Any:
        location = headers.get("location") or headers.get("uri")
        if location is not None:
            newurl = urllib.parse.urljoin(req.full_url, location)
            scheme = urllib.parse.urlsplit(newurl).scheme.lower()
            if scheme not in ("http", "https"):
                fp.close()
                raise urllib.error.URLError(
                    f"Failed to fetch {req.full_url}: redirected to {newurl}, "
                    f"and only http and https URLs are fetched, not {scheme}"
                )
        return super().http_error_302(req, fp, code, msg, headers)

    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


# urllib's default handlers, its redirects followed as above
_opener = urllib.request.build_opener(_HttpRedirectHandler)


@platform_function(name="fetch_get", inputs=[StringType], output=StringType)
async def fetch_get(url: str) -> str:
    """Perform an HTTP GET request and return the response body.

    Args:
        url: ``String`` (``str``) - URL to fetch.

    Returns:
        ``String`` (``str``) - UTF-8 decoded response body.

    Raises:
        Exception: If the URL is not http, https or data (before any
            request), the request fails or the HTTP status is not 2xx.
    """
    import asyncio

    loop = asyncio.get_event_loop()
    request = _request("Failed to fetch", url)

    def _fetch() -> str:
        response = _opener.open(request)
        status, reason, _ = _answer(request, response)
        if status < 200 or status >= 300:
            raise Exception(f"HTTP {status}: {reason}")
        return response.read().decode("utf-8")

    return await loop.run_in_executor(None, _fetch)


@platform_function(name="fetch_get_bytes", inputs=[StringType], output=BlobType)
async def fetch_get_bytes(url: str) -> EastBlob:
    """Perform an HTTP GET request and return the response body as raw bytes.

    Args:
        url: ``String`` (``str``) - URL to fetch.

    Returns:
        ``Blob`` (``EastBlob``) - raw response body bytes.

    Raises:
        Exception: If the URL is not http, https or data (before any
            request), the request fails or the HTTP status is not 2xx.
    """
    import asyncio

    loop = asyncio.get_event_loop()
    request = _request("Failed to fetch", url)

    def _fetch() -> EastBlob:
        response = _opener.open(request)
        status, reason, _ = _answer(request, response)
        if status < 200 or status >= 300:
            raise Exception(f"HTTP {status}: {reason}")
        return EastBlob(response.read())

    return await loop.run_in_executor(None, _fetch)


@platform_function(name="fetch_post", inputs=[StringType, StringType], output=StringType)
async def fetch_post(url: str, body: str) -> str:
    """Perform an HTTP POST request with a plain-text body.

    Sends ``body`` encoded as UTF-8 with ``Content-Type: text/plain``.

    Args:
        url: ``String`` (``str``) - URL to POST to.
        body: ``String`` (``str``) - request body.

    Returns:
        ``String`` (``str``) - UTF-8 decoded response body.

    Raises:
        Exception: If the URL is not http, https or data (before any
            request), the request fails or the HTTP status is not 2xx.
    """
    import asyncio

    loop = asyncio.get_event_loop()
    req = _request(
        "Failed to post to",
        url,
        data=body.encode("utf-8"),
        headers={"Content-Type": "text/plain"},
        method="POST",
    )

    def _fetch() -> str:
        response = _opener.open(req)
        status, reason, _ = _answer(req, response)
        if status < 200 or status >= 300:
            raise Exception(f"HTTP {status}: {reason}")
        return response.read().decode("utf-8")

    return await loop.run_in_executor(None, _fetch)


@platform_function(name="fetch_request", inputs=[FetchRequestConfigType], output=FetchResponseType)
async def fetch_request(config: EastStruct[FetchRequestConfig]) -> EastStruct[FetchResponse]:
    """Perform an HTTP request with full control over method, headers, and body.

    Non-2xx responses are captured rather than raised: check ``ok`` or ``status``
    on the returned struct. Network-level errors (DNS failure, connection refused,
    timeout) are raised as exceptions.

    Args:
        config: ``FetchRequestConfigType`` (``EastStruct``) with fields:

            - ``url`` (``String``): request URL.
            - ``method`` (``FetchMethodType``): HTTP verb (``GET``, ``POST``,
              ``PUT``, ``DELETE``, ``PATCH``, ``HEAD``, ``OPTIONS``).
            - ``headers`` (``Dict<String, String>``): additional request headers.
              A redirect to another origin is followed without
              ``Authorization``, ``Proxy-Authorization``, ``Cookie`` and
              ``Host``.
            - ``body`` (``Option<String>``): request body encoded as UTF-8;
              use ``none`` for bodyless methods.

    Returns:
        ``FetchResponseType`` (``EastStruct``): ``status`` (``Integer``),
        ``statusText`` (``String``), ``headers`` (``Dict<String, String>``
        with lowercase keys), ``body`` (``String``), ``ok`` (``Boolean``).

    Raises:
        Exception: If the URL is not http, https or data (before any
            request), or on network-level failure (DNS, connection, timeout).
    """
    import asyncio

    loop = asyncio.get_event_loop()

    # Cast to TypedDict for type inference (workaround until EastStruct.__getitem__ is typed)
    cfg = cast(FetchRequestConfig, config)

    # Extract config fields
    url = cfg["url"]
    method_variant = cast(HttpMethodVariant, cfg["method"])
    headers_dict = cfg["headers"]
    body_option = cast(OptionStringVariant, cfg["body"])

    # Convert method variant to string
    method = method_variant["type"]

    # Convert headers dict to Python dict
    headers = dict(headers_dict.items())

    # Get body if present
    data = None
    if body_option["type"] == "some":
        body_str = body_option["value"]
        if body_str is not None:
            data = body_str.encode("utf-8")

    # Create request
    req = _request("Failed to fetch", url, data=data, headers=headers, method=method)

    def _fetch() -> EastStruct[FetchResponse]:
        # Execute request
        try:
            response = _opener.open(req)
            status, status_text, response_headers = _answer(req, response)
            body = response.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            status = e.code
            status_text = e.msg
            body = e.read().decode("utf-8") if e.fp else ""
            response_headers = {k.lower(): v for k, v in dict(e.headers).items()}

        # Convert response headers to EastDict (lowercase keys for consistency)
        east_headers: EastDict = EastDict(StringType, StringType, response_headers)

        # Create response struct (plain dict wrapped in EastStruct)
        return EastStruct(
            {
                "status": status,
                "statusText": status_text,
                "headers": east_headers,
                "body": body,
                "ok": (200 <= status < 300),
            }
        )

    return await loop.run_in_executor(None, _fetch)


# Collected from the @platform_function decorations above.
fetch_impl = platform_functions(__name__)


__all__ = [
    "fetch_impl",
    "fetch_get",
    "fetch_get_bytes",
    "fetch_post",
    "fetch_request",
    "FetchMethodType",
    "FetchRequestConfigType",
    "FetchResponseType",
]
