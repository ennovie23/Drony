import { MercatorCoordinate } from 'maplibre-gl';

// Camera-facing quads anchored to the 3D roofs. The fire effect is symbolic.
// The shader moves the noise upward through each flame independently.
const vertex = `#version 300 es
uniform vec4 origin;
uniform vec2 size;
out vec2 uv;
void main() {
    uv = vec2(float(gl_VertexID & 1) * 2.0 - 1.0, float(gl_VertexID >> 1));
    gl_Position = origin + vec4(size * (uv - vec2(0.0, .08)), 0.0, 0.0);
}`;
const fragment = `#version 300 es
precision highp float;
uniform float phase;
uniform float lean;
in vec2 uv;
out vec4 ink;
float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
    vec2 f = fract(p);
    f = f*f*(3.0-2.0*f);
    vec2 i = floor(p);
    return mix(mix(hash(i), hash(i+vec2(1,0)),f.x),
        mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}
void main() {
    float h = uv.y;
    float x = uv.x - lean*h*h - sin(h*8.0-phase*1.7)*.13*h;
    vec2 p = vec2(x*3.0, h*3.0-phase);
    float flicker = noise(p)*.65 + noise(p*2.3)*.25 + noise(p*4.8)*.1;
    float heat = .96 - h - abs(x)*.98 + (flicker-.55)*.87;
    float alpha = smoothstep(-.16,.11,heat)*smoothstep(0.,.1,h)
        *(1.-smoothstep(.75,1.,abs(uv.x)))*(1.-smoothstep(.78,1.,h));
    vec3 color = mix(vec3(1.,.18,.02), vec3(1.,.69,.035), smoothstep(.0,.42,heat));
    color = mix(color, vec3(1.,1.,.85),smoothstep(.38,.8,heat));
    ink = vec4(color * alpha, alpha);
}`;

export function roofFlames() {
    let map, program, timer, points = [];
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const uniforms = {};
    return {
        id: 'roofFlames', type: 'custom', renderingMode: '3d',
        setFires(fires) {
            points = fires.filter(p => p.roof).map(p => ({
                ...p, coord: MercatorCoordinate.fromLngLat([p.lng, p.lat], p.roof + .14),
            }));
            map?.triggerRepaint();
        },
        onAdd(view, gl) {
            map = view;
            if (!gl.createVertexArray) return;
            program = gl.createProgram();
            for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
                const shader = gl.createShader(type);
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                gl.attachShader(program, shader);
                gl.deleteShader(shader);
            }
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                gl.deleteProgram(program);
                program = null;
                return;
            }
            for (const key of ['origin','size','phase','lean']) uniforms[key] = gl.getUniformLocation(program, key);
        },
        render(gl, { defaultProjectionData: { mainMatrix: m } }) {
            if (!program || !points.length || map.getZoom() < 15.5) return;
            // Keep Mercator translation in double precision at street zoom.
            const time = motion.matches ? 0 : performance.now() * .00155;
            const aspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
            const bearing = map.getBearing();
            const depth = gl.getParameter(gl.DEPTH_WRITEMASK);
            gl.depthMask(false);
            gl.useProgram(program);
            let visible = false;
            for (const p of points) {
                const { x, y, z } = p.coord;
                const clip = [0,1,2,3].map(i => m[i]*x + m[i+4]*y + m[i+8]*z + m[i+12]);
                if (clip[3] <= 0 || Math.max(Math.abs(clip[0]), Math.abs(clip[1])) > clip[3] * 1.1) continue;
                visible = true;
                const width = Math.hypot(m[0],m[4]) * p.coord.meterInMercatorCoordinateUnits() * p.size * 1.28;
                const wind = p.wind == null ? 0 : Math.sin((p.wind - bearing) * Math.PI / 180) * Math.min(.6, p.speed * .08);
                gl.uniform4fv(uniforms.origin, clip);
                gl.uniform2f(uniforms.size, width, width * aspect * 2.15);
                gl.uniform1f(uniforms.phase, time + (p.lat * 100000) % 50);
                gl.uniform1f(uniforms.lean, wind);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }
            gl.depthMask(depth);
            if (visible && !motion.matches && !timer) {
                timer = setTimeout(() => { timer = null; map.triggerRepaint(); }, 50);
            }
        },
        onRemove(view, gl) {
            clearTimeout(timer);
            if (program) gl.deleteProgram(program);
            map = null;
        },
    };
}
