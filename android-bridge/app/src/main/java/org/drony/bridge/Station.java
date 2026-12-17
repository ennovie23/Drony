package org.drony.bridge;

import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.InetAddress;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.NetworkInterface;
import java.net.InterfaceAddress;
import java.util.Collections;
import java.util.Arrays;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManagerFactory;

final class Station {
    private final android.net.ConnectivityManager connectivity;
    final String host;
    private final String password;
    private final X509Certificate certificate;
    private final byte[] query;
    volatile String verifiedHost;
    volatile boolean acceptsPreview, acceptsStream;
    volatile String discoveredBy;
    // Accessed only by the video executor, which serializes stream rotation and writes.
    private HttpsURLConnection upload;
    private java.io.DataOutputStream output;
    private String uploadHost;
    private long openedAt;
    private final String token;
    private final SSLSocketFactory sockets;

    Station(android.content.Context context, String profile) throws Exception {
        connectivity = (android.net.ConnectivityManager) context.getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
        JSONObject config = new JSONObject(profile);
        host = config.getString("host");
        if (!android.util.Patterns.IP_ADDRESS.matcher(host).matches()) throw new IllegalArgumentException("Invalid station address");
        token = config.getString("token");
        password = config.getString("mediaPassword");
        if (!token.matches("[0-9a-f]{48}") || !password.matches("[0-9a-f]{48}"))
            throw new IllegalArgumentException("Invalid pairing credentials");
        StringBuilder id = new StringBuilder("DRONY/1 ");
        for (byte n : MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII)))
            id.append(String.format(java.util.Locale.ROOT, "%02x", n & 255));
        query = id.toString().getBytes(StandardCharsets.US_ASCII);
        KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
        store.load(null);
        byte[] pem = config.getString("certificate").getBytes(StandardCharsets.US_ASCII);
        certificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(pem));
        store.setCertificateEntry("station", certificate);
        TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(store);
        SSLContext tls = SSLContext.getInstance("TLS");
        tls.init(null, trust.getTrustManagers(), null);
        sockets = tls.getSocketFactory();
    }

    String videoUrl(String address) {
        return "rtmp://" + address + ":1935/live/phantom4?user=phone&pass=" + password;
    }

    private android.net.Network wifi() {
        for (android.net.Network network : connectivity.getAllNetworks()) {
            android.net.NetworkCapabilities capabilities = connectivity.getNetworkCapabilities(network);
            if (capabilities != null && capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI))
                return network;
        }
        return null;
    }

    private HttpsURLConnection open(String address, String path) throws Exception {
        certificate.checkValidity();
        URL endpoint = new URL("https", address, 5443, path);
        android.net.Network network = wifi();
        HttpsURLConnection connection = (HttpsURLConnection) (network == null ?
                endpoint.openConnection() : network.openConnection(endpoint));
        connection.setSSLSocketFactory(sockets);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(1200);
            connection.setReadTimeout(1200);
        connection.setHostnameVerifier((hostname, session) -> {
            try { return certificate.equals(session.getPeerCertificates()[0]); }
            catch (javax.net.ssl.SSLPeerUnverifiedException ex) { return false; }
        });
        return connection;
    }

    private void verify(String address, String method) throws Exception {
        HttpsURLConnection connection = open(address, "/station");
        try {
            if (connection.getResponseCode() != 204) throw new java.io.IOException("Station unavailable");
            acceptsPreview = "jpeg".equals(connection.getHeaderField("X-Drony-Preview"));
            acceptsStream = "1".equals(connection.getHeaderField("X-Drony-Stream"));
            discoveredBy = method;
            verifiedHost = address;
        } finally { connection.disconnect(); }
    }

    void locate(String fallback) throws Exception {
        try (DatagramSocket socket = new DatagramSocket()) {
            android.net.Network network = wifi();
            if (network != null) network.bindSocket(socket);
            socket.setBroadcast(true);
            socket.setSoTimeout(750);
            socket.send(new DatagramPacket(query, query.length, InetAddress.getByName("255.255.255.255"), 5444));
            for (NetworkInterface iface : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!iface.isUp() || iface.isLoopback()) continue;
                for (InterfaceAddress addr : iface.getInterfaceAddresses()) {
                    InetAddress broadcast = addr.getBroadcast();
                    if (broadcast != null) {
                        try { socket.send(new DatagramPacket(query, query.length, broadcast, 5444)); }
                        catch (java.io.IOException ignored) { }
                    }
                }
            }
            DatagramPacket reply = new DatagramPacket(new byte[query.length + 1], query.length + 1);
            socket.receive(reply);
            if (!Arrays.equals(query, Arrays.copyOf(reply.getData(), reply.getLength())))
                throw new java.io.IOException("Unknown discovery reply");
            verify(reply.getAddress().getHostAddress(), "Wi-Fi discovery");
            return;
        } catch (java.io.IOException unavailable) {
            verify(fallback, "address hint");
        }
    }

    void closeUpload() {
        if (upload == null) return;
        upload.disconnect();
        output = null;
        upload = null;
    }

    void streamFrame(byte[] jpeg, String address) throws Exception {
        try {
            long now = android.os.SystemClock.elapsedRealtime();
            if (upload != null && (!address.equals(uploadHost) || now - openedAt > 4000)) {
                output.close();
                if (upload.getResponseCode() != 204) throw new java.io.IOException("Station rejected preview");
                closeUpload();
            }
            if (upload == null) {
                upload = open(address, "/preview/stream");
                upload.setRequestMethod("POST");
                upload.setDoOutput(true);
                upload.setChunkedStreamingMode(16384);
                upload.setRequestProperty("Authorization", "Bearer " + token);
                upload.setRequestProperty("Content-Type", "application/octet-stream");
                output = new java.io.DataOutputStream(upload.getOutputStream());
                uploadHost = address;
                openedAt = now;
            }
            output.writeInt(jpeg.length);
            output.write(jpeg);
            output.flush();
        } catch (Exception ex) {
            closeUpload();
            throw ex;
        }
    }

    void sendPreview(byte[] jpeg, String address) throws Exception {
        HttpsURLConnection connection = open(address, "/preview");
        try {
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Content-Type", "image/jpeg");
            connection.setFixedLengthStreamingMode(jpeg.length);
            try (OutputStream stream = connection.getOutputStream()) { stream.write(jpeg); }
            int code = connection.getResponseCode();
            if (code != 204) throw new java.io.IOException("Preview HTTP " + code);
        } finally { connection.disconnect(); }
    }

    boolean send(JSONObject packet, String address) throws Exception {
        HttpsURLConnection connection = open(address, "/telemetry");
        try {
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Content-Type", "application/json");
            byte[] data = packet.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(data.length);
            try (OutputStream stream = connection.getOutputStream()) { stream.write(data); }
            int code = connection.getResponseCode();
            if (code != 204) throw new java.io.IOException("HTTP " + code);
            return "true".equals(connection.getHeaderField("X-Video-Ready"));
        } finally { connection.disconnect(); }
    }
}
