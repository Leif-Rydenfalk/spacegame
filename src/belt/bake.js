// works out sounds away from the picture, so no frame waits for one
import { render } from '3d-ui/sound.js';
onmessage = e => { const { name, k, rate, i } = e.data, d = render(k, rate, 1 + (i - 1) * 0.045, i * 977 + 13); postMessage({ name, d }, [d.buffer]); };
