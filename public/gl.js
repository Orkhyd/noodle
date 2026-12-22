/** A WebGL2 context that fills its canvas with one fragment shader. Returns null when unavailable. */
export function fullscreen(canvas, fragment) {
  const gl = canvas?.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, "#version 300 es\nlayout(location = 0) in vec2 corner; void main() { gl_Position = vec4(corner, 0.0, 1.0); }"],
    [gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;\n${fragment}`],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const known = {};
  const at = (name) => (known[name] ??= gl.getUniformLocation(program, name));
  return {
    gl,
    at,
    /** Matches the canvas to its size on the page. */
    resize(width, height, density) {
      const [w, h] = [Math.max(1, Math.round(width * density)), Math.max(1, Math.round(height * density))];
      if (canvas.width !== w || canvas.height !== h) {
        Object.assign(canvas, { width: w, height: h });
        gl.viewport(0, 0, w, h);
      }
    },
    draw: () => gl.drawArrays(gl.TRIANGLES, 0, 3),
  };
}

export const calm = matchMedia("(prefers-reduced-motion: reduce)");
