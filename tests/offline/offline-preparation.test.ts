import { describe, expect, it, vi } from 'vitest';
import { saveCompletePack } from '../../src/application/services/offline-preparation';
import type { OfflinePack } from '../../src/application/interfaces/offline-pack';

const createPack = () => ({
  available: true,
  prepare: vi.fn(async () => {}),
  status: vi.fn(async () => ({ shell: false, models: false })),
  onChange: vi.fn(() => () => {}),
  repairShell: vi.fn(async () => ({ shell: true, models: false })),
  saveModels: vi.fn(async () => ({ shell: true, models: true })),
}) satisfies OfflinePack;

describe('offline pack orchestration with an injected implementation', () => {
  it('can repair a missing shell before requesting every model', async () => {
    const pack = createPack();
    await expect(saveCompletePack(pack)).resolves.toEqual({ shell: true, models: true });
    expect(pack.repairShell).toHaveBeenCalledOnce();
    expect(pack.repairShell.mock.invocationCallOrder[0]).toBeLessThan(pack.saveModels.mock.invocationCallOrder[0]!);
  });
  it('does not download optional files when shell repair fails', async () => {
    const pack = createPack();
    pack.repairShell.mockResolvedValue({ shell: false, models: false });
    await expect(saveCompletePack(pack)).rejects.toThrow('Offline shell');
    expect(pack.saveModels).not.toHaveBeenCalled();
  });
  it('does not claim offline models after partial saving', async () => {
    const pack = createPack();
    pack.status.mockResolvedValue({ shell: true, models: false });
    pack.saveModels.mockResolvedValue({ shell: true, models: false });
    await expect(saveCompletePack(pack)).rejects.toThrow('Offline models');
    expect(pack.repairShell).not.toHaveBeenCalled();
  });
});
