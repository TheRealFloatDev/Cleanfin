// hls.js ships its "light" build (no subtitles/alt-audio/EME/CMCD, ~100 KB
// smaller) without its own type entry in 1.5.x; it has the same API.
declare module 'hls.js/dist/hls.light.mjs' {
  import Hls from 'hls.js';
  export default Hls;
}
