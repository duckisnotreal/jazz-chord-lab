// The keys of a digital piano that is connected with a cable or by Bluetooth (browser). Safari cannot do this.

export const canConnect = () => typeof globalThis.navigator?.requestMIDIAccess === 'function';

const NOTE_ON = 0x90;

/** The key that goes down, or null for everything else that a piano says. @param {ArrayLike<number>} data */
export const pressed = (data) => ((data[0] & 0xf0) === NOTE_ON && data[2] > 0 ? data[1] : null);

/**
 * Call it inside a tap: the browser asks for permission.
 * @param {{onPress:(midi:number)=>void, onPianos:(names:string[])=>void}} on onPianos: which are connected, now and whenever that changes
 */
export async function connectPiano({ onPress, onPianos }) {
  const access = await navigator.requestMIDIAccess();
  const listen = () => {
    const pianos = [...access.inputs.values()].filter((x) => x.state === 'connected');
    for (const piano of pianos) {
      piano.onmidimessage = ({ data }) => {
        const midi = pressed(data);
        if (midi !== null) onPress(midi);
      };
    }
    onPianos(pianos.map((x) => x.name ?? ''));
  };
  access.onstatechange = listen;
  listen();
}
