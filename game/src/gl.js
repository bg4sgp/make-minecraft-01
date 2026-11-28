// WebGL1 rendering for Tidebound Isles: shaders, matrix maths and draw calls.
// One program draws everything textured (chunks, sea, clouds); a second,
// simpler one draws the block highlight. Fog and a day-cycle tint are folded
// into the fragment shader so the whole world breathes with the sun.

const VERT_SRC = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute float aShade;
uniform mat4 uMVP;
uniform mat4 uModel;
varying vec2 vUV;
varying float vShade;
varying float vDist;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vec4 view = uMVP * world;
  vUV = aUV;
  vShade = aShade;
  vDist = length(view.xyz);
  gl_Position = view;
}
`;

const FRAG_SRC = `
precision mediump float;
uniform sampler2D uTex;
uniform vec3 uTint;
uniform vec3 uFogColor;
uniform vec2 uFogRange;
uniform float uAlpha;
uniform vec2 uUVScroll;
uniform float uFlat; // 1.0 = ignore texture, draw uTint (clouds)
uniform float uTileMode; // 1.0 = vUV is tile-local; wrap scroll inside one tile
uniform vec2 uTileOrigin;
uniform vec2 uTileSize;
varying vec2 vUV;
varying float vShade;
varying float vDist;
void main() {
  vec2 sampleUV = vUV;
  if (uTileMode > 0.5) {
    sampleUV = uTileOrigin + fract(vUV + uUVScroll) * uTileSize;
  }
  vec4 tex = texture2D(uTex, sampleUV);
  vec3 base = mix(tex.rgb, vec3(1.0), uFlat);
  vec3 color = base * vShade * uTint;
  float f = smoothstep(uFogRange.x, uFogRange.y, vDist);
  color = mix(color, uFogColor, f);
  gl_FragColor = vec4(color, uAlpha);
}
`;

const LINE_VERT_SRC = `
attribute vec3 aPos;
uniform mat4 uMVP;
void main() { gl_Position = uMVP * vec4(aPos, 1.0); }
`;

const LINE_FRAG_SRC = `
precision mediump float;
uniform vec4 uColor;
void main() { gl_FragColor = uColor; }
`;

function compileShader(gl, type, src) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error('shader failed: ' + gl.getShaderInfoLog(shader));
  }
  return shader;
}

function makeProgram(gl, vertSrc, fragSrc) {
  const program = gl.createProgram();
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertSrc));
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragSrc));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error('program link failed: ' + gl.getProgramInfoLog(program));
  }
  return program;
}

// --- small matrix helpers (column-major, like WebGL expects) ---------------

export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export function multiplyMat(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row] * b[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

// View matrix for a camera at (x,y,z) looking along yaw/pitch (radians).
// Yaw 0 faces -Z; positive yaw turns toward -X... we keep the convention
// simple: forward = (sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch))
// negated, matching the player module's movement maths.
export function viewFromYawPitch(x, y, z, yaw, pitch) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // Rotation rows built from the camera basis vectors.
  const fwd = [-sy * cp, sp, -cy * cp];
  const right = [cy, 0, -sy];
  const up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  const m = new Float32Array(16);
  m[0] = right[0]; m[1] = up[0]; m[2] = -fwd[0]; m[3] = 0;
  m[4] = right[1]; m[5] = up[1]; m[6] = -fwd[1]; m[7] = 0;
  m[8] = right[2]; m[9] = up[2]; m[10] = -fwd[2]; m[11] = 0;
  m[12] = -(right[0] * x + right[1] * y + right[2] * z);
  m[13] = -(up[0] * x + up[1] * y + up[2] * z);
  m[14] = fwd[0] * x + fwd[1] * y + fwd[2] * z;
  m[15] = 1;
  return m;
}

export function identityMat() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

export function translateMat(x, y, z) {
  const m = identityMat();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

// --- renderer ---------------------------------------------------------------

export class Renderer {
  constructor(canvas, atlasCanvas) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false })
      || canvas.getContext('experimental-webgl');
    if (!gl) throw new Error('WebGL is not available in this browser');
    this.gl = gl;
    this.canvas = canvas;
    this.uintExt = gl.getExtension('OES_element_index_uint');

    this.program = makeProgram(gl, VERT_SRC, FRAG_SRC);
    this.lineProgram = makeProgram(gl, LINE_VERT_SRC, LINE_FRAG_SRC);
    this.loc = {
      pos: gl.getAttribLocation(this.program, 'aPos'),
      uv: gl.getAttribLocation(this.program, 'aUV'),
      shade: gl.getAttribLocation(this.program, 'aShade'),
      mvp: gl.getUniformLocation(this.program, 'uMVP'),
      model: gl.getUniformLocation(this.program, 'uModel'),
      tex: gl.getUniformLocation(this.program, 'uTex'),
      tint: gl.getUniformLocation(this.program, 'uTint'),
      fogColor: gl.getUniformLocation(this.program, 'uFogColor'),
      fogRange: gl.getUniformLocation(this.program, 'uFogRange'),
      alpha: gl.getUniformLocation(this.program, 'uAlpha'),
      uvScroll: gl.getUniformLocation(this.program, 'uUVScroll'),
      flat: gl.getUniformLocation(this.program, 'uFlat'),
      tileMode: gl.getUniformLocation(this.program, 'uTileMode'),
      tileOrigin: gl.getUniformLocation(this.program, 'uTileOrigin'),
      tileSize: gl.getUniformLocation(this.program, 'uTileSize'),
    };
    this.lineLoc = {
      pos: gl.getAttribLocation(this.lineProgram, 'aPos'),
      mvp: gl.getUniformLocation(this.lineProgram, 'uMVP'),
      color: gl.getUniformLocation(this.lineProgram, 'uColor'),
    };

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texture = tex;

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    return this.canvas.width / Math.max(1, this.canvas.height);
  }

  // Upload a mesh from mesher.js into GPU buffers (replacing any old ones).
  upload(mesh, old) {
    const gl = this.gl;
    if (old) this.dispose(old);
    if (!mesh || mesh.indexCount === 0) return null;
    const make = (data, target) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(target, buf);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return buf;
    };
    return {
      pos: make(mesh.positions, gl.ARRAY_BUFFER),
      uv: make(mesh.uvs, gl.ARRAY_BUFFER),
      shade: make(mesh.shades, gl.ARRAY_BUFFER),
      idx: make(mesh.indices, gl.ELEMENT_ARRAY_BUFFER),
      count: mesh.indexCount,
    };
  }

  dispose(gpuMesh) {
    if (!gpuMesh) return;
    const gl = this.gl;
    gl.deleteBuffer(gpuMesh.pos);
    gl.deleteBuffer(gpuMesh.uv);
    gl.deleteBuffer(gpuMesh.shade);
    gl.deleteBuffer(gpuMesh.idx);
  }

  beginFrame(skyColor) {
    const gl = this.gl;
    gl.clearColor(skyColor[0], skyColor[1], skyColor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.loc.tex, 0);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  // Draw one GPU mesh. opts: { model, tint, fogColor, fogRange, alpha,
  // uvScroll, flat, transparent }
  draw(gpuMesh, mvp, opts) {
    if (!gpuMesh) return;
    const gl = this.gl;
    const o = opts || {};
    if (o.doubleSide) gl.disable(gl.CULL_FACE);
    else gl.enable(gl.CULL_FACE);
    if (o.transparent) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
    } else {
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }
    gl.uniformMatrix4fv(this.loc.mvp, false, mvp);
    gl.uniformMatrix4fv(this.loc.model, false, o.model || identityMat());
    const tint = o.tint || [1, 1, 1];
    gl.uniform3f(this.loc.tint, tint[0], tint[1], tint[2]);
    const fog = o.fogColor || [0.7, 0.85, 1];
    gl.uniform3f(this.loc.fogColor, fog[0], fog[1], fog[2]);
    const range = o.fogRange || [40, 110];
    gl.uniform2f(this.loc.fogRange, range[0], range[1]);
    gl.uniform1f(this.loc.alpha, o.alpha === undefined ? 1 : o.alpha);
    const scroll = o.uvScroll || [0, 0];
    gl.uniform2f(this.loc.uvScroll, scroll[0], scroll[1]);
    gl.uniform1f(this.loc.flat, o.flat ? 1 : 0);
    if (o.tile) {
      gl.uniform1f(this.loc.tileMode, 1);
      gl.uniform2f(this.loc.tileOrigin, o.tile.origin[0], o.tile.origin[1]);
      gl.uniform2f(this.loc.tileSize, o.tile.size[0], o.tile.size[1]);
    } else {
      gl.uniform1f(this.loc.tileMode, 0);
      gl.uniform2f(this.loc.tileOrigin, 0, 0);
      gl.uniform2f(this.loc.tileSize, 1, 1);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, gpuMesh.pos);
    gl.enableVertexAttribArray(this.loc.pos);
    gl.vertexAttribPointer(this.loc.pos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpuMesh.uv);
    gl.enableVertexAttribArray(this.loc.uv);
    gl.vertexAttribPointer(this.loc.uv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpuMesh.shade);
    gl.enableVertexAttribArray(this.loc.shade);
    gl.vertexAttribPointer(this.loc.shade, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpuMesh.idx);
    const type = this.uintExt ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    gl.drawElements(gl.TRIANGLES, gpuMesh.count, type, 0);
  }

  // A wire box around the targeted block; alpha grows while mining.
  drawHighlight(mvp, x, y, z, alpha) {
    const gl = this.gl;
    const e = 0.002;
    const x0 = x - e, y0 = y - e, z0 = z - e;
    const x1 = x + 1 + e, y1 = y + 1 + e, z1 = z + 1 + e;
    const corners = [
      [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
      [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
    ];
    const edges = [
      0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7,
    ];
    const verts = new Float32Array(edges.length * 3);
    edges.forEach((ci, i) => {
      verts[i * 3] = corners[ci][0];
      verts[i * 3 + 1] = corners[ci][1];
      verts[i * 3 + 2] = corners[ci][2];
    });
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
    gl.useProgram(this.lineProgram);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(this.lineLoc.mvp, false, mvp);
    gl.uniform4f(this.lineLoc.color, 0.05, 0.05, 0.05, alpha);
    gl.enableVertexAttribArray(this.lineLoc.pos);
    gl.vertexAttribPointer(this.lineLoc.pos, 3, gl.FLOAT, false, 0, 0);
    gl.lineWidth(2);
    gl.drawArrays(gl.LINES, 0, edges.length);
    gl.deleteBuffer(buf);
    gl.useProgram(this.program);
  }
}
