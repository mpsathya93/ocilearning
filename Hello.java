import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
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
  private static final int MAX_SQL = 1_000_000;
  private static final String DB_HOST = System.getenv().getOrDefault("DB_HOST", "").trim();
  private static final int DB_PORT = Integer.parseInt(System.getenv().getOrDefault("DB_PORT", "3306"));
  private static final String DB_NAME = System.getenv().getOrDefault("DB_NAME", "").trim();
  private static final String DB_USER = System.getenv().getOrDefault("DB_USER", "");
  private static final String DB_PASSWORD = System.getenv().getOrDefault("DB_PASSWORD", "");
  private static final String DB_SSL = System.getenv().getOrDefault("DB_SSL", "REQUIRED");
  private static final String ADMIN_USER = System.getenv().getOrDefault("ADMIN_USER", "");
  private static final String ADMIN_PASSWORD = System.getenv().getOrDefault("ADMIN_PASSWORD", "");
  private static final Path DATA = Path.of(
      System.getenv().getOrDefault("ALBUM_DATA", "/var/lib/talking-photo-album"));
  private static final Pattern BOUNDARY = Pattern.compile("boundary=\\\"?([^;\\\"]+)");

  public static void main(String[] args) throws Exception {
    Files.createDirectories(DATA);
    HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", PORT), 0);
    server.createContext("/api/memories", Hello::handleApi);
    server.createContext("/api/admin/sql", Hello::handleSqlApi);
    server.createContext("/admin/sql", Hello::handleSqlPage);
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

  private static void handleSqlPage(HttpExchange exchange) throws IOException {
    if (!exchange.getRequestMethod().equalsIgnoreCase("GET")
        || !exchange.getRequestURI().getPath().equals("/admin/sql")) {
      send(exchange, 404, "Not found", "text/plain; charset=utf-8");
      return;
    }
    if (!authorizeAdmin(exchange)) return;
    send(exchange, 200, SQL_PAGE, "text/html; charset=utf-8");
  }

  private static void handleSqlApi(HttpExchange exchange) throws IOException {
    if (!authorizeAdmin(exchange)) return;
    if (!exchange.getRequestMethod().equalsIgnoreCase("POST")) {
      send(exchange, 405, "Method not allowed", "text/plain; charset=utf-8");
      return;
    }
    byte[] body = exchange.getRequestBody().readAllBytes();
    if (body.length > MAX_SQL) {
      send(exchange, 413, "SQL statement is too large", "text/plain; charset=utf-8");
      return;
    }
    String sql = new String(body, StandardCharsets.UTF_8).trim();
    if (sql.isBlank()) {
      send(exchange, 400, "SQL statement is required", "text/plain; charset=utf-8");
      return;
    }
    try {
      send(exchange, 200, executeSql(sql), "application/json; charset=utf-8");
    } catch (SQLException error) {
      send(exchange, 500, "{\"error\":\"" + esc(error.getMessage() == null ? "Database error" : error.getMessage()) + "\"}",
          "application/json; charset=utf-8");
    }
  }

  private static boolean authorizeAdmin(HttpExchange exchange) throws IOException {
    exchange.getResponseHeaders().set("Cache-Control", "no-store");
    if (!databaseConfigured()) {
      send(exchange, 503, "SQL admin is not configured", "text/plain; charset=utf-8");
      return false;
    }
    String header = exchange.getRequestHeaders().getFirst("Authorization");
    String supplied = "";
    if (header != null && header.regionMatches(true, 0, "Basic ", 0, 6)) {
      try {
        supplied = new String(Base64.getDecoder().decode(header.substring(6).trim()), StandardCharsets.UTF_8);
      } catch (IllegalArgumentException ignored) {
        // Fall through to the normal unauthorized response.
      }
    }
    String expected = ADMIN_USER + ":" + ADMIN_PASSWORD;
    String actual = supplied;
    boolean valid = MessageDigest.isEqual(
        actual.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8));
    if (!valid) {
      exchange.getResponseHeaders().set("WWW-Authenticate", "Basic realm=\"Talking Photo Album SQL\"");
      send(exchange, 401, "Authentication required", "text/plain; charset=utf-8");
      return false;
    }
    return true;
  }

  private static boolean databaseConfigured() {
    return !DB_HOST.isBlank() && !DB_USER.isBlank() && !DB_PASSWORD.isBlank()
        && !ADMIN_USER.isBlank() && !ADMIN_PASSWORD.isBlank();
  }

  private static String executeSql(String sql) throws SQLException {
    try (Connection connection = DriverManager.getConnection(jdbcUrl(), DB_USER, DB_PASSWORD);
         Statement statement = connection.createStatement()) {
      boolean hasResult = statement.execute(sql);
      if (!hasResult) {
        return "{\"ok\":true,\"updateCount\":" + statement.getUpdateCount() + "}";
      }

      try (ResultSet results = statement.getResultSet()) {
        ResultSetMetaData meta = results.getMetaData();
        StringBuilder json = new StringBuilder("{\"ok\":true,\"columns\":[");
        for (int column = 1; column <= meta.getColumnCount(); column++) {
          if (column > 1) json.append(',');
          json.append('"').append(esc(meta.getColumnLabel(column))).append('"');
        }
        json.append("],\"rows\":[");
        int rowCount = 0;
        while (results.next() && rowCount < 5000) {
          if (rowCount++ > 0) json.append(',');
          json.append('[');
          for (int column = 1; column <= meta.getColumnCount(); column++) {
            if (column > 1) json.append(',');
            json.append(jsonValue(results.getObject(column)));
          }
          json.append(']');
        }
        json.append("],\"truncated\":").append(results.next()).append('}');
        return json.toString();
      }
    }
  }

  private static String jdbcUrl() {
    String database = DB_NAME.isBlank() ? "/" : "/" + DB_NAME;
    return "jdbc:mysql://" + DB_HOST + ":" + DB_PORT + database
        + "?sslMode=" + DB_SSL + "&serverTimezone=UTC&allowMultiQueries=true";
  }

  private static String jsonValue(Object value) {
    if (value == null) return "null";
    if (value instanceof Number || value instanceof Boolean) return value.toString();
    return "\"" + esc(String.valueOf(value)) + "\"";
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

  private static final String SQL_PAGE = String.join("\n",
      "<!doctype html>",
      "<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
      "<title>SQL Admin · Talking Photo Album</title>",
      "<style>",
      ":root{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#e5e7eb;background:#111827}body{max-width:1200px;margin:0 auto;padding:28px}h1{font:700 2rem system-ui,sans-serif;margin:0 0 8px}p{color:#9ca3af;font:14px system-ui,sans-serif}.warning{padding:13px 15px;margin:20px 0;border:1px solid #92400e;border-radius:10px;background:#451a03;color:#fcd34d;font:14px system-ui,sans-serif}.file-picker{display:block;margin:14px 0;color:#d1d5db;font:14px system-ui,sans-serif}.file-picker input{display:block;margin-top:8px;color:#d1d5db}textarea{display:block;width:100%;min-height:180px;padding:15px;box-sizing:border-box;resize:vertical;border:1px solid #374151;border-radius:10px;background:#030712;color:#d1fae5;font:14px/1.5 inherit}button{margin:12px 0;padding:11px 18px;border:0;border-radius:8px;background:#8b5cf6;color:#fff;font:700 14px system-ui,sans-serif;cursor:pointer}button:disabled{opacity:.6;cursor:wait}#status{min-height:1.5em;color:#a7f3d0;font:14px system-ui,sans-serif}.table-wrap{overflow:auto;margin-top:15px;border:1px solid #374151;border-radius:10px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:9px 11px;text-align:left;white-space:pre-wrap;border-bottom:1px solid #1f2937}th{color:#c4b5fd;background:#1f2937}td{color:#d1d5db;vertical-align:top}code{color:#c4b5fd}",
      "</style></head><body><h1>SQL Admin Console</h1><p>Connected with the database credentials configured for this application.</p>",
      "<div class=\"warning\">This console can create, alter, and drop anything permitted by the configured database user. Review uploaded SQL carefully and keep this page private.</div>",
      "<label class=\"file-picker\">Load a .sql file<input id=\"file\" type=\"file\" accept=\".sql,text/plain\"><small>Maximum file size: 1 MB. The file is loaded into the editor before running.</small></label>",
      "<textarea id=\"sql\" spellcheck=\"false\" placeholder=\"CREATE TABLE example (id INT PRIMARY KEY);\"></textarea><button id=\"run\">Run SQL</button><div id=\"status\"></div><div id=\"result\"></div>",
      "<script>",
      "const sql=document.querySelector('#sql'),file=document.querySelector('#file'),run=document.querySelector('#run'),status=document.querySelector('#status'),result=document.querySelector('#result');",
      "const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};",
      "function showTable(data){result.replaceChildren();if(!data.columns){return}const wrap=node('div'),table=node('table'),head=node('tr'),thead=node('thead');for(const col of data.columns)head.append(node('th',col));thead.append(head);table.append(thead);const body=node('tbody');for(const row of data.rows){const tr=node('tr');for(const value of row)tr.append(node('td',value===null?'NULL':String(value)));body.append(tr)}table.append(body);wrap.className='table-wrap';wrap.append(table);result.append(wrap)}",
      "file.addEventListener('change',async()=>{const selected=file.files[0];if(!selected)return;if(selected.size>1048576){status.textContent='SQL file is larger than 1 MB.';file.value='';return}try{sql.value=await selected.text();status.textContent='Loaded '+selected.name+'. Review it, then click Run SQL.'}catch(error){status.textContent='Could not read that SQL file.'}});",
      "run.addEventListener('click',async()=>{const statement=sql.value.trim();if(!statement){status.textContent='Enter or load a SQL statement first.';return}run.disabled=true;status.textContent='Running…';result.replaceChildren();try{const r=await fetch('/api/admin/sql',{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:statement});const data=await r.json();if(!r.ok)throw new Error(data.error||'SQL request failed');status.textContent=data.columns?'Returned '+data.rows.length+' row(s).'+(data.truncated?' More rows were omitted.':''):('SQL request completed. Updated '+data.updateCount+' row(s).');showTable(data)}catch(error){status.textContent=error.message}finally{run.disabled=false}});",
      "</script></body></html>");

  private static final String PAGE = String.join("\n",
      "<!doctype html>",
      "<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
      "<title>Talking Photo Album</title>",
      "<style>",
      ":root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;color:#1f2937;background:#f7f8fc;line-height:1.5}",
      "*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(circle at 8% 0%,#ece9ff 0,transparent 30rem),#f7f8fc}main,header{max-width:1180px;margin:0 auto;padding-left:24px;padding-right:24px}",
      "header{padding-top:58px;padding-bottom:30px}.eyebrow{margin:0 0 12px;color:#7058d8;font-size:.78rem;font-weight:800;letter-spacing:.16em;text-transform:uppercase}.hero{display:flex;align-items:end;justify-content:space-between;gap:28px}h1{max-width:650px;margin:0;color:#182033;font-size:clamp(2.25rem,6vw,4.6rem);letter-spacing:-.06em;line-height:.98}.sub{max-width:520px;margin:18px 0 0;color:#667085;font-size:1.08rem}",
      ".layout{display:grid;grid-template-columns:minmax(280px,350px) 1fr;gap:26px;padding-bottom:60px}.panel,.card{background:rgba(255,255,255,.9);border:1px solid #e4e7f0;border-radius:24px;box-shadow:0 18px 50px rgba(50,46,100,.08)}.panel{padding:24px;align-self:start;position:sticky;top:20px}.panel h2,.memories h2{margin:0;color:#182033;letter-spacing:-.03em}.panel-intro{margin:8px 0 20px;color:#667085;font-size:.92rem}.field{display:block;margin:16px 0}.field span{display:block;margin-bottom:7px;color:#344054;font-size:.86rem;font-weight:750}.required{color:#7058d8}.hint{display:block;margin-top:6px;color:#98a2b3;font-size:.78rem}",
      "input,textarea,button{font:inherit;width:100%;border-radius:12px}input,textarea{padding:12px 13px;color:#1f2937;background:#fbfcfe;border:1px solid #d9deea;outline:none;transition:border-color .2s,box-shadow .2s}input:focus,textarea:focus{border-color:#8067e8;box-shadow:0 0 0 4px #8067e822}textarea{min-height:94px;resize:vertical}input[type=file]{padding:9px;font-size:.86rem}button{margin-top:4px;padding:13px 16px;color:#fff;background:#7058d8;border:0;box-shadow:0 8px 18px #7058d83b;cursor:pointer;font-weight:750;transition:transform .2s,background .2s}button:hover{background:#5e48c4;transform:translateY(-1px)}button:disabled{opacity:.65;cursor:wait;transform:none}.status{min-height:1.5em;margin:13px 2px 0;color:#7058d8;font-size:.88rem}",
      ".memories{min-width:0}.section-heading{display:flex;align-items:baseline;justify-content:space-between;gap:16px;margin:3px 0 16px}.section-heading p{margin:0;color:#98a2b3;font-size:.88rem}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(235px,1fr));gap:18px}.card{overflow:hidden;padding:0}.card img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:#eceef5}.card-body{padding:17px 18px 19px}.card h3{margin:0 0 6px;color:#182033;font-size:1.08rem;letter-spacing:-.02em}.card p{min-height:1.5em;margin:0;color:#667085;white-space:pre-wrap}.date{display:block;margin-top:12px;color:#98a2b3;font-size:.76rem}.card audio{display:block;width:100%;margin-top:15px}.message{grid-column:1/-1;padding:42px 20px;text-align:center;border:1px dashed #cdd3e2;border-radius:20px;color:#667085}.message strong{display:block;margin-bottom:5px;color:#344054;font-size:1.05rem}@media(max-width:780px){header{padding-top:36px}.hero{display:block}.layout{grid-template-columns:1fr}.panel{position:static}.section-heading{margin-top:4px}}",
      "</style></head><body>",
      "<header><p class=\"eyebrow\">A little archive of big moments</p><div class=\"hero\"><div><h1>Stories worth remembering.</h1><p class=\"sub\">Keep the places, people, and voices that make a photograph feel like home.</p></div></div></header>",
      "<main class=\"layout\"><section class=\"panel\"><h2>Add a memory</h2><p class=\"panel-intro\">Save a photo with a few words and an optional narration.</p><form id=\"form\">",
      "<label class=\"field\"><span>Title <b class=\"required\">*</b></span><input name=\"title\" required maxlength=\"200\" placeholder=\"Summer in Ooty\"></label>",
      "<label class=\"field\"><span>Caption</span><textarea name=\"caption\" maxlength=\"500\" placeholder=\"What made this moment special?\"></textarea><small class=\"hint\">Up to 500 characters</small></label>",
      "<label class=\"field\"><span>Photo <b class=\"required\">*</b></span><input name=\"photo\" type=\"file\" accept=\"image/*\" required><small class=\"hint\">JPG, PNG, GIF, or WebP · 50 MB total limit</small></label>",
      "<label class=\"field\"><span>Narration <small>(optional)</small></span><input name=\"audio\" type=\"file\" accept=\"audio/*\"></label>",
      "<button id=\"save\">Save memory</button><div class=\"status\" id=\"status\" role=\"status\" aria-live=\"polite\"></div></form></section>",
      "<section class=\"memories\"><div class=\"section-heading\"><h2>Memories</h2><p id=\"count\"></p></div><div id=\"grid\" class=\"grid\"></div></section></main>",
      "<script>",
      "const form=document.querySelector('#form'),grid=document.querySelector('#grid'),status=document.querySelector('#status'),save=document.querySelector('#save'),count=document.querySelector('#count');",
      "const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};",
      "async function load(){grid.replaceChildren();count.textContent='Loading…';try{const r=await fetch('/api/memories');if(!r.ok)throw new Error('Could not load memories');const memories=await r.json();count.textContent=memories.length+' '+(memories.length===1?'memory':'memories');",
      "if(!memories.length){const empty=node('div',undefined,'message');empty.append(node('strong','Your album is ready.'),node('span','Your first memory will appear here.'));grid.append(empty);return}",
      "for(const m of memories){const card=node('article',undefined,'card');const img=node('img');img.src=m.photoUrl;img.alt=m.title;const body=node('div',undefined,'card-body');body.append(node('h3',m.title),node('p',m.caption));if(m.createdAt){const date=new Date(m.createdAt);if(!Number.isNaN(date.valueOf()))body.append(node('small',date.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}),'date'))}if(m.audioUrl){const audio=node('audio');audio.controls=true;audio.preload='none';audio.src=m.audioUrl;body.append(audio)}card.append(img,body);grid.append(card)}}catch(error){count.textContent='';const message=node('div',undefined,'message');message.append(node('strong','We could not open the album.'),node('span','Refresh the page and try again.'));grid.append(message)}}",
      "form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;status.textContent='Saving your memory…';try{const r=await fetch('/api/memories',{method:'POST',body:new FormData(form)});if(!r.ok)throw new Error(await r.text());form.reset();status.textContent='Saved — it is now part of your album.';await load()}catch(error){status.textContent='Could not save memory. Please check the files and try again.'}finally{save.disabled=false}});load();",
      "</script></body></html>");
}
