// Helpers of the hidden tests of N6, included by both hidden test files (`include!`). Public API of hyper only, plus
// tokio, bytes and http-body-util (dependencies of the crate's tests). Every exchange is bounded in time: a test that
// would wait forever fails instead.
#[allow(unused_imports)]
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener as StdListener, TcpStream as StdStream};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http_body_util::{BodyExt, Empty, Full};
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper::{Request, Response};

#[allow(unused_imports)]
use hyper::client::conn::http1 as client_http1;
#[allow(unused_imports)]
use hyper::server::conn::http1 as server_http1;

const WAIT: Duration = Duration::from_secs(10);

/// A tokio TCP stream seen through hyper's own I/O traits.
struct Io(tokio::net::TcpStream);

impl hyper::rt::Read for Io {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        mut buf: hyper::rt::ReadBufCursor<'_>,
    ) -> Poll<std::io::Result<()>> {
        let n = unsafe {
            let mut tbuf = tokio::io::ReadBuf::uninit(buf.as_mut());
            match tokio::io::AsyncRead::poll_read(Pin::new(&mut self.get_mut().0), cx, &mut tbuf) {
                Poll::Ready(Ok(())) => tbuf.filled().len(),
                other => return other,
            }
        };
        unsafe { buf.advance(n) };
        Poll::Ready(Ok(()))
    }
}

impl hyper::rt::Write for Io {
    fn poll_write(self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
        tokio::io::AsyncWrite::poll_write(Pin::new(&mut self.get_mut().0), cx, buf)
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        tokio::io::AsyncWrite::poll_flush(Pin::new(&mut self.get_mut().0), cx)
    }
    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        tokio::io::AsyncWrite::poll_shutdown(Pin::new(&mut self.get_mut().0), cx)
    }
}

/// A message head of exactly `len` bytes: `first` line, the `headers` lines (each ending in CRLF), one padding header
/// and the empty line that ends the head.
fn head(first: &str, headers: &str, len: usize) -> Vec<u8> {
    let base = format!("{first}\r\n{headers}X-Pad: \r\n\r\n");
    assert!(len >= base.len(), "head of {len} bytes is too short for {base:?}");
    let s = format!("{first}\r\n{headers}X-Pad: {}\r\n\r\n", "a".repeat(len - base.len()));
    assert_eq!(s.len(), len);
    s.into_bytes()
}

/// A head that never ends: the first line and one header line that keeps going for `len` bytes in all.
fn endless_head(first: &str, len: usize) -> Vec<u8> {
    let base = format!("{first}\r\nX-Long: ");
    let mut v = base.clone().into_bytes();
    v.extend(std::iter::repeat(b'a').take(len - base.len()));
    v
}

/// `count` small header lines of `each` bytes (name, value and CRLF).
fn many_headers(count: usize, each: usize) -> String {
    (0..count)
        .map(|i| {
            let name = format!("X-H{i:03}: ");
            format!("{name}{}\r\n", "v".repeat(each - name.len() - 2))
        })
        .collect()
}

/// A chunked body "hello" ending with one trailer `X-Trailer` whose value has `value_len` bytes.
fn chunked_with_trailer(value_len: usize) -> Vec<u8> {
    format!("5\r\nhello\r\n0\r\nX-Trailer: {}\r\n\r\n", "t".repeat(value_len)).into_bytes()
}

fn cat(parts: &[&[u8]]) -> Vec<u8> {
    parts.concat()
}

/// What a body gave: its length and the length of the `x-trailer` trailer, or the error.
type BodyOutcome = Result<(usize, Option<usize>), String>;

async fn read_body<B>(body: B) -> BodyOutcome
where
    B: hyper::body::Body,
    B::Error: std::fmt::Display,
{
    match tokio::time::timeout(WAIT, body.collect()).await {
        Err(_) => Err("the body did not end in time".into()),
        Ok(Err(e)) => Err(format!("body error: {e}")),
        Ok(Ok(c)) => {
            let t = c.trailers().and_then(|t| t.get("x-trailer")).map(|v| v.len());
            Ok((c.to_bytes().len(), t))
        }
    }
}

/// What happened on one server connection.
struct Served {
    /// the bytes the client read, until the connection closed or nothing came for 10 s
    response: String,
    /// the client saw the connection closed (EOF or reset) before its 10 s wait ran out
    closed: bool,
    /// the result of `serve_connection`; None if it did not end within 15 s
    conn: Option<Result<(), hyper::Error>>,
    /// how many requests reached the service
    calls: usize,
    /// for each call, what its request body gave
    bodies: Vec<BodyOutcome>,
}

impl Served {
    fn statuses(&self) -> Vec<u16> {
        self.response
            .match_indices("HTTP/1.1 ")
            .filter_map(|(i, _)| self.response.get(i + 9..i + 12))
            .filter_map(|s| s.parse().ok())
            .collect()
    }
    fn too_large(&self) -> bool {
        matches!(&self.conn, Some(Err(e)) if e.is_parse_too_large())
    }
}

/// Serves one connection with a builder set by `configure`; a client thread writes `raw` in one write, then reads
/// until the connection closes. The service reads the whole request body, then answers 200 "ok".
async fn serve(configure: impl FnOnce(&mut server_http1::Builder), raw: Vec<u8>) -> Served {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let client = std::thread::spawn(move || {
        let mut tcp = StdStream::connect(addr).unwrap();
        tcp.set_read_timeout(Some(WAIT)).unwrap();
        let _ = tcp.write_all(&raw);
        let mut got = Vec::new();
        let mut buf = [0u8; 8192];
        let closed = loop {
            match tcp.read(&mut buf) {
                Ok(0) => break true,
                Ok(n) => got.extend_from_slice(&buf[..n]),
                Err(e) if e.kind() == ErrorKind::ConnectionReset => break true,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => break false,
            }
        };
        (String::from_utf8_lossy(&got).into_owned(), closed)
    });
    let (sock, _) = listener.accept().await.unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let bodies = Arc::new(Mutex::new(Vec::new()));
    let (c2, b2) = (calls.clone(), bodies.clone());
    let svc = service_fn(move |req: Request<Incoming>| {
        let (c, b) = (c2.clone(), b2.clone());
        async move {
            c.fetch_add(1, Ordering::SeqCst);
            let r = read_body(req.into_body()).await;
            b.lock().unwrap().push(r);
            Ok::<_, std::convert::Infallible>(Response::new(Full::new(Bytes::from_static(b"ok"))))
        }
    });
    let mut builder = server_http1::Builder::new();
    configure(&mut builder);
    let conn = tokio::time::timeout(Duration::from_secs(15), builder.serve_connection(Io(sock), svc))
        .await
        .ok();
    let (response, closed) = tokio::task::spawn_blocking(move || client.join().unwrap()).await.unwrap();
    let bodies = std::mem::take(&mut *bodies.lock().unwrap());
    Served { response, closed, conn, calls: calls.load(Ordering::SeqCst), bodies }
}

/// A raw HTTP/1.1 server on a thread: for each of `responses`, it reads one request head and writes the response in
/// one write. After the last one it keeps the connection open until the client closes it (at most 20 s).
fn raw_server(responses: Vec<Vec<u8>>) -> (std::net::SocketAddr, std::thread::JoinHandle<()>) {
    let listener = StdListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let t = std::thread::spawn(move || {
        let (mut sock, _) = listener.accept().unwrap();
        sock.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        let mut pending: Vec<u8> = Vec::new();
        let mut buf = [0u8; 4096];
        for r in responses {
            loop {
                if let Some(i) = pending.windows(4).position(|w| w == b"\r\n\r\n") {
                    pending.drain(..i + 4);
                    break;
                }
                match sock.read(&mut buf) {
                    Ok(0) | Err(_) => return,
                    Ok(n) => pending.extend_from_slice(&buf[..n]),
                }
            }
            if sock.write_all(&r).is_err() {
                return;
            }
        }
        loop {
            match sock.read(&mut buf) {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
        }
    });
    (addr, t)
}

/// A client connection made with a builder set by `configure`, against `raw_server(responses)`; sends one GET per
/// response, in order, and stops at the first error. Each result: the status and what the body gave, or the error of
/// `send_request`.
async fn fetch(
    configure: impl FnOnce(&mut client_http1::Builder),
    responses: Vec<Vec<u8>>,
) -> Vec<Result<(u16, BodyOutcome), hyper::Error>> {
    let n = responses.len();
    let (addr, server) = raw_server(responses);
    let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
    let mut builder = client_http1::Builder::new();
    configure(&mut builder);
    let (mut sender, conn) = builder.handshake::<_, Empty<Bytes>>(Io(tcp)).await.unwrap();
    let driver = tokio::spawn(async move {
        let _ = conn.await;
    });
    let mut out = Vec::new();
    for i in 0..n {
        let req = Request::builder().uri(format!("/r{i}")).header("host", "x").body(Empty::new()).unwrap();
        let res = tokio::time::timeout(WAIT, sender.send_request(req))
            .await
            .expect("the client got no answer and no error in time");
        match res {
            Ok(res) => {
                let status = res.status().as_u16();
                let body = read_body(res.into_body()).await;
                out.push(Ok((status, body)));
            }
            Err(e) => {
                out.push(Err(e));
                break;
            }
        }
    }
    drop(sender);
    driver.abort();
    let _ = tokio::task::spawn_blocking(move || server.join()).await;
    out
}

/// A response head of exactly `len` bytes with a status line 200 and the given header lines.
fn response_head(headers: &str, len: usize) -> Vec<u8> {
    head("HTTP/1.1 200 OK", headers, len)
}

fn too_large<T>(r: &Result<T, hyper::Error>) -> bool {
    matches!(r, Err(e) if e.is_parse_too_large())
}
