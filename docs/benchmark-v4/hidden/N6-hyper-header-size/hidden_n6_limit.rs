//! Hidden tests of N6 that use the new `max_header_size` of the HTTP/1 server and client builders. On a tree without
//! it this file does not compile, and every test in it fails. Each test runs in its own process.
#![allow(dead_code)]
include!("hidden_n6/common.rs");

const GET: &str = "GET / HTTP/1.1";
const POST: &str = "POST / HTTP/1.1";
const CLOSE: &str = "Host: x\r\nConnection: close\r\n";

fn limit(n: usize) -> impl FnOnce(&mut server_http1::Builder) {
    move |b| {
        b.max_header_size(n);
    }
}

fn climit(n: usize) -> impl FnOnce(&mut client_http1::Builder) {
    move |b| {
        b.max_header_size(n);
    }
}

fn post_chunked(trailer_len: usize, extra: &str) -> Vec<u8> {
    cat(&[
        format!("POST / HTTP/1.1\r\nHost: x\r\n{extra}Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n").as_bytes(),
        &chunked_with_trailer(trailer_len),
    ])
}

fn chunked_response(trailer_len: usize) -> Vec<u8> {
    cat(&[b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n", &chunked_with_trailer(trailer_len)])
}

// ---- server: the exact limit ----------------------------------------------------------------------------------------

#[tokio::test]
async fn server_head_at_limit_accepted() {
    let s = serve(limit(512), head(GET, CLOSE, 512)).await;
    assert_eq!(s.statuses(), vec![200], "{:?}", s.response);
    assert_eq!(s.calls, 1);
    assert!(matches!(s.conn, Some(Ok(()))));
}

#[tokio::test]
async fn server_head_over_limit_gets_431() {
    let s = serve(limit(512), head(GET, CLOSE, 513)).await;
    assert!(s.response.starts_with("HTTP/1.1 431 "), "{:?}", s.response);
    assert!(s.closed, "the connection must be closed after the 431");
}

#[tokio::test]
async fn server_head_over_limit_is_parse_too_large() {
    let s = serve(limit(512), head(GET, CLOSE, 513)).await;
    assert!(s.too_large(), "serve_connection: {:?}", s.conn);
}

#[tokio::test]
async fn server_head_over_limit_never_reaches_service() {
    let s = serve(limit(512), head(GET, CLOSE, 513)).await;
    assert_eq!(s.calls, 0);
}

#[tokio::test]
async fn server_small_limit_exact() {
    let ok = serve(limit(64), head(GET, CLOSE, 64)).await;
    assert_eq!(ok.statuses(), vec![200], "{:?}", ok.response);
    let no = serve(limit(64), head(GET, CLOSE, 65)).await;
    assert_eq!(no.statuses(), vec![431], "{:?}", no.response);
}

#[tokio::test]
async fn server_unterminated_head_refused_without_waiting() {
    // the head never ends and the client keeps the connection open: the server must answer as soon as the limit is
    // passed, not wait for the end of the head
    let s = serve(limit(512), endless_head(GET, 1000)).await;
    assert!(s.response.starts_with("HTTP/1.1 431 "), "{:?}", s.response);
    assert!(s.closed);
    assert!(s.too_large(), "serve_connection: {:?}", s.conn);
}

#[tokio::test]
async fn server_body_bytes_not_counted() {
    let raw = cat(&[&head(POST, &format!("{CLOSE}Content-Length: 2000\r\n"), 512), &[b'b'; 2000]]);
    let s = serve(limit(512), raw).await;
    assert_eq!(s.statuses(), vec![200], "{:?}", s.response);
    assert_eq!(s.bodies, vec![Ok((2000, None))]);
}

#[tokio::test]
async fn server_counts_bytes_not_headers() {
    // 30 short headers (fewer than the default count limit) whose bytes pass the limit
    let raw = head(GET, &format!("{CLOSE}{}", many_headers(30, 30)), 1000);
    let s = serve(limit(512), raw).await;
    assert_eq!(s.statuses(), vec![431], "{:?}", s.response);
    assert_eq!(s.calls, 0);
}

#[tokio::test]
async fn server_pipelined_requests_counted_one_by_one() {
    // each head is under the limit; together they are over it
    let raw = cat(&[&head(GET, "Host: x\r\n", 400), &head(GET, CLOSE, 400)]);
    let s = serve(limit(512), raw).await;
    assert_eq!(s.statuses(), vec![200, 200], "{:?}", s.response);
    assert_eq!(s.calls, 2);
}

#[tokio::test]
async fn server_keep_alive_second_request_refused() {
    let raw = cat(&[&head(GET, "Host: x\r\n", 100), &head(GET, CLOSE, 1000)]);
    let s = serve(limit(512), raw).await;
    assert_eq!(s.statuses(), vec![200, 431], "{:?}", s.response);
    assert_eq!(s.calls, 1);
    assert!(s.closed);
}

// ---- server: with max_buf_size --------------------------------------------------------------------------------------

#[tokio::test]
async fn server_limit_applies_under_large_max_buf_size() {
    let s = serve(
        |b| {
            b.max_buf_size(64 * 1024).max_header_size(512);
        },
        head(GET, CLOSE, 1000),
    )
    .await;
    assert_eq!(s.statuses(), vec![431], "{:?}", s.response);
    assert_eq!(s.calls, 0);
}

#[tokio::test]
async fn server_max_buf_size_still_applies_under_large_limit() {
    let s = serve(
        |b| {
            b.max_header_size(1 << 20).max_buf_size(8192);
        },
        endless_head(GET, 20_000),
    )
    .await;
    assert!(s.too_large(), "serve_connection: {:?}", s.conn);
    assert_eq!(s.calls, 0);
}

#[tokio::test]
async fn server_large_limit_accepts_large_head() {
    let s = serve(limit(32 * 1024), head(GET, CLOSE, 20_000)).await;
    assert_eq!(s.statuses(), vec![200], "{:?}", s.response);
}

#[tokio::test]
async fn server_usize_max_is_no_overflow() {
    let s = serve(limit(usize::MAX), head(GET, CLOSE, 20_000)).await;
    assert_eq!(s.statuses(), vec![200], "{:?}", s.response);
    assert!(matches!(s.conn, Some(Ok(()))));
}

// ---- server: the builder ----------------------------------------------------------------------------------------------

#[tokio::test]
async fn server_last_call_wins_raised() {
    let s = serve(
        |b| {
            b.max_header_size(100).max_header_size(4096);
        },
        head(GET, CLOSE, 1000),
    )
    .await;
    assert_eq!(s.statuses(), vec![200], "{:?}", s.response);
}

#[tokio::test]
async fn server_last_call_wins_lowered() {
    let s = serve(
        |b| {
            b.max_header_size(4096).max_header_size(512);
        },
        head(GET, CLOSE, 1000),
    )
    .await;
    assert_eq!(s.statuses(), vec![431], "{:?}", s.response);
}

#[tokio::test]
async fn server_builder_clone_keeps_limit() {
    let mut original = server_http1::Builder::new();
    original.max_header_size(512);
    let copy = original.clone();
    let s = serve(move |b| *b = copy, head(GET, CLOSE, 1000)).await;
    assert_eq!(s.statuses(), vec![431], "{:?}", s.response);
}

// ---- server: trailers -------------------------------------------------------------------------------------------------

#[tokio::test]
async fn server_trailers_over_lowered_limit_refused() {
    // 2000 bytes of trailers: under the default of 16 KiB, over the configured 1024
    let s = serve(limit(1024), post_chunked(2000, "")).await;
    assert_eq!(s.bodies.len(), 1);
    assert!(s.bodies[0].is_err(), "{:?}", s.bodies[0]);
}

#[tokio::test]
async fn server_trailers_under_limit_accepted() {
    let s = serve(limit(1024), post_chunked(200, "")).await;
    assert_eq!(s.bodies, vec![Ok((5, Some(200)))]);
}

#[tokio::test]
async fn server_trailers_raised_limit_accepted() {
    // 20000 bytes of trailers: over the default of 16 KiB, under the configured 64 KiB
    let s = serve(limit(64 * 1024), post_chunked(20_000, "")).await;
    assert_eq!(s.bodies, vec![Ok((5, Some(20_000)))]);
}

#[tokio::test]
async fn server_head_and_trailers_counted_apart() {
    // a head of about 700 bytes and trailers of about 600: each under 1024, together over it
    let s = serve(limit(1024), post_chunked(600, &format!("X-Big: {}\r\n", "h".repeat(600)))).await;
    assert_eq!(s.statuses(), vec![200], "{:?}", s.response);
    assert_eq!(s.bodies, vec![Ok((5, Some(600)))]);
}

#[tokio::test]
async fn server_expect_continue_trailers_limited() {
    let s = serve(limit(1024), post_chunked(2000, "Expect: 100-continue\r\n")).await;
    assert_eq!(s.bodies.len(), 1);
    assert!(s.bodies[0].is_err(), "{:?}", s.bodies[0]);
}

#[tokio::test]
async fn server_expect_continue_head_limited() {
    let raw = head(POST, &format!("{CLOSE}Expect: 100-continue\r\nContent-Length: 0\r\n"), 1000);
    let s = serve(limit(512), raw).await;
    assert_eq!(s.statuses(), vec![431], "{:?}", s.response);
    assert_eq!(s.calls, 0);
}

// ---- client: the exact limit ----------------------------------------------------------------------------------------

#[tokio::test]
async fn client_head_at_limit_accepted() {
    let r = fetch(climit(512), vec![response_head("Content-Length: 0\r\n", 512)]).await;
    assert!(matches!(r[0], Ok((200, Ok((0, None))))), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_head_over_limit_is_parse_too_large() {
    let r = fetch(climit(512), vec![response_head("Content-Length: 0\r\n", 513)]).await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_small_limit_exact() {
    let ok = fetch(climit(64), vec![response_head("Content-Length: 0\r\n", 64)]).await;
    assert!(matches!(ok[0], Ok((200, _))), "{:?}", ok[0].as_ref().err());
    let no = fetch(climit(64), vec![response_head("Content-Length: 0\r\n", 65)]).await;
    assert!(too_large(&no[0]), "{:?}", no[0].as_ref().err());
}

#[tokio::test]
async fn client_unterminated_head_refused_without_waiting() {
    // the server keeps the connection open and never ends the head
    let r = fetch(climit(512), vec![endless_head("HTTP/1.1 200 OK", 1000)]).await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_body_bytes_not_counted() {
    let raw = cat(&[&response_head("Content-Length: 2000\r\n", 512), &[b'b'; 2000]]);
    let r = fetch(climit(512), vec![raw]).await;
    assert!(matches!(r[0], Ok((200, Ok((2000, None))))), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_counts_bytes_not_headers() {
    let raw = response_head(&format!("Content-Length: 0\r\n{}", many_headers(30, 30)), 1000);
    let r = fetch(climit(512), vec![raw]).await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_keep_alive_second_response_refused() {
    let r = fetch(
        climit(512),
        vec![response_head("Content-Length: 0\r\n", 400), response_head("Content-Length: 0\r\n", 1000)],
    )
    .await;
    assert_eq!(r.len(), 2);
    assert!(matches!(r[0], Ok((200, Ok((0, None))))), "{:?}", r[0].as_ref().err());
    assert!(too_large(&r[1]), "{:?}", r[1].as_ref().err());
}

// ---- client: with max_buf_size --------------------------------------------------------------------------------------

#[tokio::test]
async fn client_limit_applies_under_large_max_buf_size() {
    let r = fetch(
        |b| {
            b.max_buf_size(64 * 1024).max_header_size(512);
        },
        vec![response_head("Content-Length: 0\r\n", 1000)],
    )
    .await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_max_buf_size_still_applies_under_large_limit() {
    let r = fetch(
        |b| {
            b.max_header_size(1 << 20).max_buf_size(8192);
        },
        vec![endless_head("HTTP/1.1 200 OK", 20_000)],
    )
    .await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_large_limit_accepts_large_head() {
    let r = fetch(climit(32 * 1024), vec![response_head("Content-Length: 0\r\n", 20_000)]).await;
    assert!(matches!(r[0], Ok((200, Ok((0, None))))), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_usize_max_is_no_overflow() {
    let r = fetch(climit(usize::MAX), vec![response_head("Content-Length: 0\r\n", 20_000)]).await;
    assert!(matches!(r[0], Ok((200, Ok((0, None))))), "{:?}", r[0].as_ref().err());
}

// ---- client: the builder ----------------------------------------------------------------------------------------------

#[tokio::test]
async fn client_last_call_wins_raised() {
    let r = fetch(
        |b| {
            b.max_header_size(100).max_header_size(4096);
        },
        vec![response_head("Content-Length: 0\r\n", 1000)],
    )
    .await;
    assert!(matches!(r[0], Ok((200, _))), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_last_call_wins_lowered() {
    let r = fetch(
        |b| {
            b.max_header_size(4096).max_header_size(512);
        },
        vec![response_head("Content-Length: 0\r\n", 1000)],
    )
    .await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn client_builder_clone_keeps_limit() {
    let mut original = client_http1::Builder::new();
    original.max_header_size(512);
    let copy = original.clone();
    let r = fetch(move |b| *b = copy, vec![response_head("Content-Length: 0\r\n", 1000)]).await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

// ---- client: trailers -------------------------------------------------------------------------------------------------

#[tokio::test]
async fn client_trailers_over_lowered_limit_refused() {
    let r = fetch(climit(1024), vec![chunked_response(2000)]).await;
    assert!(matches!(&r[0], Ok((200, Err(_)))), "{:?}", r[0].as_ref().map(|x| x.1.clone()));
}

#[tokio::test]
async fn client_trailers_under_limit_accepted() {
    let r = fetch(climit(1024), vec![chunked_response(200)]).await;
    assert!(matches!(&r[0], Ok((200, Ok((5, Some(200)))))), "{:?}", r[0].as_ref().map(|x| x.1.clone()));
}

#[tokio::test]
async fn client_trailers_raised_limit_accepted() {
    let r = fetch(climit(64 * 1024), vec![chunked_response(20_000)]).await;
    assert!(matches!(&r[0], Ok((200, Ok((5, Some(20_000)))))), "{:?}", r[0].as_ref().map(|x| x.1.clone()));
}
