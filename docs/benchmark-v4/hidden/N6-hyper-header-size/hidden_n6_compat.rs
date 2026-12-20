//! Hidden tests of N6 that use no new name: they compile on any tree, and pin what must not change when the new limit
//! is not set. Each test runs in its own process.
#![allow(dead_code)]
include!("hidden_n6/common.rs");

const SERVER_GET: &str = "GET / HTTP/1.1";

#[tokio::test]
async fn compat_server_default_accepts_large_head() {
    let s = serve(|_| {}, head(SERVER_GET, "Host: x\r\nConnection: close\r\n", 20_000)).await;
    assert_eq!(s.statuses(), vec![200], "{:?}", s.response);
    assert_eq!(s.calls, 1);
    assert!(matches!(s.conn, Some(Ok(()))));
}

#[tokio::test]
async fn compat_server_default_buffer_limit_still_refuses() {
    // the default read buffer limit (about 400 KiB) still ends a head that never ends (a complete head may get
    // through in one read, so the buffer limit is only exact on a head that is not complete)
    let s = serve(|_| {}, endless_head(SERVER_GET, 1_000_000)).await;
    assert!(s.too_large(), "serve_connection: {:?}", s.conn);
    assert_eq!(s.calls, 0);
}

#[tokio::test]
async fn compat_server_max_buf_size_refuses() {
    let s = serve(
        |b| {
            b.max_buf_size(8192);
        },
        endless_head(SERVER_GET, 20_000),
    )
    .await;
    assert!(s.too_large(), "serve_connection: {:?}", s.conn);
    assert_eq!(s.calls, 0);
}

#[tokio::test]
async fn compat_server_max_headers_count_refuses() {
    let raw = head(SERVER_GET, &format!("Host: x\r\n{}", many_headers(20, 20)), 600);
    let s = serve(
        |b| {
            b.max_headers(10);
        },
        raw,
    )
    .await;
    assert_eq!(s.statuses(), vec![431], "{:?}", s.response);
    assert_eq!(s.calls, 0);
}

#[tokio::test]
async fn compat_server_default_trailers_accepted() {
    let raw = cat(&[
        b"POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
        &chunked_with_trailer(4000),
    ]);
    let s = serve(|_| {}, raw).await;
    assert_eq!(s.bodies.len(), 1);
    assert_eq!(s.bodies[0], Ok((5, Some(4000))));
}

#[tokio::test]
async fn compat_server_default_trailer_limit_refuses() {
    // trailers keep their default limit (16 KiB) when nothing is configured
    let raw = cat(&[
        b"POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
        &chunked_with_trailer(20_000),
    ]);
    let s = serve(|_| {}, raw).await;
    assert_eq!(s.bodies.len(), 1);
    assert!(s.bodies[0].is_err(), "{:?}", s.bodies[0]);
}

#[tokio::test]
async fn compat_server_pipelined_large_heads() {
    let raw = cat(&[
        &head(SERVER_GET, "Host: x\r\n", 6000),
        &head(SERVER_GET, "Host: x\r\nConnection: close\r\n", 6000),
    ]);
    let s = serve(|_| {}, raw).await;
    assert_eq!(s.statuses(), vec![200, 200], "{:?}", s.response);
    assert_eq!(s.calls, 2);
}

#[tokio::test]
async fn compat_client_default_accepts_large_head() {
    let r = fetch(|_| {}, vec![response_head("Content-Length: 0\r\n", 20_000)]).await;
    assert!(matches!(r[0], Ok((200, Ok((0, None))))), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn compat_client_max_buf_size_refuses() {
    let r = fetch(
        |b| {
            b.max_buf_size(8192);
        },
        vec![endless_head("HTTP/1.1 200 OK", 20_000)],
    )
    .await;
    assert!(too_large(&r[0]), "{:?}", r[0].as_ref().err());
}

#[tokio::test]
async fn compat_client_default_trailers_accepted() {
    let raw = cat(&[b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n", &chunked_with_trailer(4000)]);
    let r = fetch(|_| {}, vec![raw]).await;
    assert!(matches!(&r[0], Ok((200, Ok((5, Some(4000)))))), "{:?}", r[0].as_ref().map(|x| x.1.clone()));
}

#[tokio::test]
async fn compat_client_default_trailer_limit_refuses() {
    let raw = cat(&[b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n", &chunked_with_trailer(20_000)]);
    let r = fetch(|_| {}, vec![raw]).await;
    assert!(matches!(&r[0], Ok((200, Err(_)))), "{:?}", r[0].as_ref().map(|x| x.1.clone()));
}

#[tokio::test]
async fn compat_client_keep_alive_two_responses() {
    let r = fetch(
        |_| {},
        vec![
            response_head("Content-Length: 0\r\n", 6000),
            response_head("Content-Length: 0\r\n", 6000),
        ],
    )
    .await;
    assert_eq!(r.len(), 2);
    assert!(r.iter().all(|x| matches!(x, Ok((200, Ok((0, None)))))));
}
