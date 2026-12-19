import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class Hello {
  private static final int PORT = Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
  private static final long MAX_UPLOAD = 50L * 1024 * 1024;
  private static final Path DATA = Path.of(
      System.getenv().getOrDefault("ALBUM_DATA", "/var/lib/talking-photo-album"));
  private static final Pattern BOUNDARY = Pattern.compile("boundary=\\\"?([^;\\\"]+)");

  public static void main(String[] args) throws Exception {
    Files.createDirectories(DATA);
    HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", PORT), 0);
    server.createContext("/api/memories", Hello::handleApi);
    server.createContext("/media", Hello::handleMedia);
    server.createContext("/", Hello::handleHome);
    server.setExecutor(Executors.newFixedThreadPool(8));
    server.start();
    System.out.println("Talking Photo Album listening on " + PORT);
  }

  private static void handleHome(HttpExchange exchange) throws IOException {
    if (!exchange.getRequestMethod().equalsIgnoreCase("GET") || !exchange.getRequestURI().getPath().equals("/")) {
      send(exchange, 404, "Not found", "text/plain; charset=utf-8");
      return;
    }
    send(exchange, 200, PAGE, "text/html; charset=utf-8");
  }

  private static void handleApi(HttpExchange exchange) throws IOException {
    String method = exchange.getRequestMethod().toUpperCase();
    if (method.equals("GET")) {
      listMemories(exchange);
    } else if (method.equals("POST")) {
      createMemory(exchange);
    } else {
      send(exchange, 405, "Method not allowed", "text/plain; charset=utf-8");
    }
  }

  private static void listMemories(HttpExchange exchange) throws IOException {
    List<String> json = new ArrayList<>();
    try (var dirs = Files.list(DATA)) {
      dirs.filter(Files::isDirectory)
          .sorted(Comparator.comparing((Path p) -> p.getFileName().toString()).reversed())
          .forEach(dir -> {
            try {
              Properties p = loadMeta(dir);
              String id = dir.getFileName().toString();
              String photo = p.getProperty("photo", "");
              String audio = p.getProperty("audio", "");
              json.add("{" +
                  "\"id\":\"" + esc(id) + "\"," +
                  "\"title\":\"" + esc(p.getProperty("title", "Untitled memory")) + "\"," +
                  "\"caption\":\"" + esc(p.getProperty("caption", "")) + "\"," +
                  "\"createdAt\":\"" + esc(p.getProperty("createdAt", "")) + "\"," +
                  "\"photoUrl\":\"/media/" + esc(id) + "/" + esc(photo) + "\"," +
                  "\"audioUrl\":" + (audio.isBlank() ? "null" : "\"/media/" + esc(id) + "/" + esc(audio) + "\"") +
                  "}");
            } catch (IOException ignored) {
              // Ignore a partially written memory and keep serving the album.
            }
          });
    }
    send(exchange, 200, "[" + String.join(",", json) + "]", "application/json; charset=utf-8");
  }

  private static void createMemory(HttpExchange exchange) throws IOException {
    String contentType = exchange.getRequestHeaders().getFirst("Content-Type");
    if (contentType == null || !contentType.startsWith("multipart/form-data")) {
      send(exchange, 400, "Expected multipart/form-data", "text/plain; charset=utf-8");
      return;
    }
    long announced = -1;
    String lengthHeader = exchange.getRequestHeaders().getFirst("Content-Length");
    if (lengthHeader != null) {
      try { announced = Long.parseLong(lengthHeader); } catch (NumberFormatException ignored) {}
    }
    if (announced > MAX_UPLOAD) {
      send(exchange, 413, "Upload too large (50 MB maximum)", "text/plain; charset=utf-8");
      return;
    }
    Matcher matcher = BOUNDARY.matcher(contentType);
    if (!matcher.find()) {
      send(exchange, 400, "Missing multipart boundary", "text/plain; charset=utf-8");
      return;
    }
    byte[] body = exchange.getRequestBody().readAllBytes();
    if (body.length > MAX_UPLOAD) {
      send(exchange, 413, "Upload too large (50 MB maximum)", "text/plain; charset=utf-8");
      return;
    }
    Map<String, Part> parts = parseMultipart(body, matcher.group(1));
    Part photo = parts.get("photo");
    if (photo == null || photo.data.length == 0 || !photo.contentType.startsWith("image/")) {
      send(exchange, 400, "A photo is required", "text/plain; charset=utf-8");
      return;
    }

    String id = UUID.randomUUID().toString();
    Path dir = DATA.resolve(id);
    Files.createDirectories(dir);
    String photoName = "photo" + extension(photo.filename, photo.contentType, ".jpg");
    Files.write(dir.resolve(photoName), photo.data, StandardOpenOption.CREATE_NEW);

    Properties meta = new Properties();
    meta.setProperty("title", field(parts, "title", "Untitled memory"));
    meta.setProperty("caption", field(parts, "caption", ""));
    meta.setProperty("createdAt", Instant.now().toString());
    meta.setProperty("photo", photoName);

    Part audio = parts.get("audio");
    if (audio != null && audio.data.length > 0 && audio.contentType.startsWith("audio/")) {
      String audioName = "narration" + extension(audio.filename, audio.contentType, ".mp3");
      Files.write(dir.resolve(audioName), audio.data, StandardOpenOption.CREATE_NEW);
      meta.setProperty("audio", audioName);
    }
    try (var out = Files.newOutputStream(dir.resolve("meta.properties"), StandardOpenOption.CREATE_NEW)) {
      meta.store(out, "Talking Photo Album memory");
    }
    send(exchange, 201, "{\"id\":\"" + esc(id) + "\"}", "application/json; charset=utf-8");
  }

  private static void handleMedia(HttpExchange exchange) throws IOException {
    if (!exchange.getRequestMethod().equalsIgnoreCase("GET")) {
      send(exchange, 405, "Method not allowed", "text/plain; charset=utf-8");
      return;
    }
    String[] bits = exchange.getRequestURI().getPath().split("/");
    if (bits.length != 3 || !bits[1].matches("[0-9a-fA-F-]{36}") || !bits[2].matches("[A-Za-z0-9_.-]+")) {
      send(exchange, 404, "Not found", "text/plain; charset=utf-8");
      return;
    }
    Path file = DATA.resolve(bits[1]).resolve(bits[2]).normalize();
    if (!Files.isRegularFile(file) || !file.getParent().equals(DATA.resolve(bits[1]).normalize())) {
      send(exchange, 404, "Not found", "text/plain; charset=utf-8");
      return;
    }
    exchange.getResponseHeaders().set("Content-Type", contentType(file));
    exchange.getResponseHeaders().set("Cache-Control", "public, max-age=3600");
    exchange.sendResponseHeaders(200, Files.size(file));
    try (var out = exchange.getResponseBody()) {
      Files.copy(file, out);
    }
  }

  private static Map<String, Part> parseMultipart(byte[] body, String boundary) {
    Map<String, Part> parts = new HashMap<>();
    byte[] marker = ("--" + boundary).getBytes(StandardCharsets.ISO_8859_1);
    int pos = indexOf(body, marker, 0);
    while (pos >= 0) {
      pos += marker.length;
      if (pos + 1 < body.length && body[pos] == '-' && body[pos + 1] == '-') break;
      if (pos + 1 < body.length && body[pos] == '\r' && body[pos + 1] == '\n') pos += 2;
      int headerEnd = indexOf(body, new byte[]{'\r', '\n', '\r', '\n'}, pos);
      if (headerEnd < 0) break;
      int next = indexOf(body, ("\r\n--" + boundary).getBytes(StandardCharsets.ISO_8859_1), headerEnd + 4);
      if (next < 0) break;
      String headers = new String(body, pos, headerEnd - pos, StandardCharsets.ISO_8859_1);
      Matcher disposition = Pattern.compile("name=\"([^\"]+)\"").matcher(headers);
      if (disposition.find()) {
        Matcher filename = Pattern.compile("filename=\"([^\"]*)\"").matcher(headers);
        String name = disposition.group(1);
        String file = filename.find() ? filename.group(1) : "";
        String type = "application/octet-stream";
        Matcher ct = Pattern.compile("(?i)Content-Type:\\s*([^\\r\\n]+)").matcher(headers);
        if (ct.find()) type = ct.group(1).trim().toLowerCase();
        parts.put(name, new Part(name, file, type, java.util.Arrays.copyOfRange(body, headerEnd + 4, next)));
      }
      pos = next + 2;
    }
    return parts;
  }

  private static int indexOf(byte[] source, byte[] target, int from) {
    outer: for (int i = from; i <= source.length - target.length; i++) {
      for (int j = 0; j < target.length; j++) if (source[i + j] != target[j]) continue outer;
      return i;
    }
    return -1;
  }

  private static String field(Map<String, Part> parts, String name, String fallback) {
    Part p = parts.get(name);
    if (p == null) return fallback;
    String value = new String(p.data, StandardCharsets.UTF_8).trim();
    return value.isBlank() ? fallback : value.substring(0, Math.min(value.length(), 200));
  }

  private static String extension(String filename, String type, String fallback) {
    String lower = filename == null ? "" : filename.toLowerCase();
    for (String ext : new String[]{".jpg", ".jpeg", ".png", ".gif", ".webp", ".mp3", ".wav", ".ogg", ".m4a", ".webm"}) {
      if (lower.endsWith(ext)) return ext;
    }
    if (type.contains("png")) return ".png";
    if (type.contains("webp")) return ".webp";
    if (type.contains("wav")) return ".wav";
    if (type.contains("ogg")) return ".ogg";
    return fallback;
  }

  private static Properties loadMeta(Path dir) throws IOException {
    Properties p = new Properties();
    try (var in = Files.newInputStream(dir.resolve("meta.properties"))) { p.load(in); }
    return p;
  }

  private static String contentType(Path file) {
    String detected = URLConnection.guessContentTypeFromName(file.toString());
    return detected == null ? "application/octet-stream" : detected;
  }

  private static String esc(String value) {
    return value.replace("\\", "\\\\").replace("\"", "\\\"")
        .replace("\r", "\\r").replace("\n", "\\n");
  }

  private static void send(HttpExchange exchange, int status, String body, String type) throws IOException {
    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", type);
    exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
    exchange.sendResponseHeaders(status, bytes.length);
    try (var out = exchange.getResponseBody()) { out.write(bytes); }
  }

  private static final class Part {
    final String name;
    final String filename;
    final String contentType;
    final byte[] data;
    Part(String name, String filename, String contentType, byte[] data) {
      this.name = name; this.filename = filename; this.contentType = contentType; this.data = data;
    }
  }

  private static final String PAGE = String.join("\n",
      "<!doctype html>",
      "<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
      "<title>Talking Photo Album</title>",
      "<style>",
      ":root{font-family:system-ui,sans-serif;color:#28231f;background:#fff8ef}body{max-width:1100px;margin:0 auto;padding:28px}",
      "h1{margin-bottom:4px}.sub{color:#756b61}.panel,.card{background:white;border:1px solid #eadfd2;border-radius:18px;padding:18px;box-shadow:0 5px 20px #6d4d1712}",
      ".panel{margin:24px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:18px}.card img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px;background:#eee}.card h3{margin:12px 0 4px}.card p{white-space:pre-wrap;color:#655b52}label{display:block;margin:10px 0 5px;font-weight:650}input,textarea,button{font:inherit;width:100%;box-sizing:border-box;padding:10px;border:1px solid #d7c8b7;border-radius:9px}textarea{min-height:70px}button{margin-top:14px;background:#7548d8;color:white;border:0;cursor:pointer}audio{width:100%;margin-top:8px}.status{min-height:1.3em;color:#7548d8}",
      "</style></head><body>",
      "<h1>Talking Photo Album</h1><div class=\"sub\">Relive family trips through narrated photos.</div>",
      "<section class=\"panel\"><h2>Add a memory</h2><form id=\"form\">",
      "<label>Title<input name=\"title\" required maxlength=\"200\" placeholder=\"Summer in Ooty\"></label>",
      "<label>Caption<textarea name=\"caption\" maxlength=\"500\" placeholder=\"What made this moment special?\"></textarea></label>",
      "<label>Photo<input name=\"photo\" type=\"file\" accept=\"image/*\" required></label>",
      "<label>Narration (optional)<input name=\"audio\" type=\"file\" accept=\"audio/*\"></label>",
      "<button>Save memory</button><div class=\"status\" id=\"status\"></div></form></section>",
      "<main><h2>Memories</h2><div id=\"grid\" class=\"grid\"></div></main>",
      "<script>",
      "const form=document.querySelector('#form'),grid=document.querySelector('#grid'),status=document.querySelector('#status');",
      "const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};",
      "async function load(){const r=await fetch('/api/memories');const memories=await r.json();grid.replaceChildren();",
      "if(!memories.length){grid.append(node('p','Your first memory will appear here.'));return}",
      "for(const m of memories){const card=node('article',undefined,'card');const img=node('img');img.src=m.photoUrl;img.alt=m.title;card.append(img,node('h3',m.title),node('p',m.caption));",
      "if(m.audioUrl){const audio=node('audio');audio.controls=true;audio.src=m.audioUrl;card.append(audio)}grid.append(card)}}",
      "form.addEventListener('submit',async e=>{e.preventDefault();status.textContent='Saving…';const r=await fetch('/api/memories',{method:'POST',body:new FormData(form)});status.textContent=r.ok?'Saved.':'Could not save memory.';if(r.ok){form.reset();load()}});load();",
      "</script></body></html>");
}
