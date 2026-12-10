import { describe, expect, it } from 'vitest';
import { totalFileBytes } from '../validation';

const file = (size: number) => new File([new Uint8Array(size)], 'a.jpg', { type: 'image/jpeg' });

describe('totalFileBytes', () => {
  it('suma archivos de los campos visibles', () => {
    expect(totalFileBytes({ photos: [file(1000), file(500)] })).toBe(1500);
  });
  it('ignora valores que no son archivos', () => {
    expect(totalFileBytes({ photos: [], first_name: 'x' })).toBe(0);
  });
});
