// Keep the simulation paused between attempts. Only a successful setup can
// consume the old sector's key and resume the game.
export function createSectorSync({ load, prepare, commit, pause, showLoading, showFailure }) {
  let pending = false;
  return async function start(x, z) {
    if (pending) return;
    pending = true;
    pause(true);
    async function attempt() {
      const stopLoading = showLoading();
      let prepared;
      try {
        const section = await load(x, z);
        prepared = prepare(section);
      } catch (error) {
        let retried = false;
        showFailure(error, () => {
          if (retried) return;
          retried = true;
          return attempt();
        });
        return;
      } finally {
        stopLoading();
      }
      // After consuming a key, replaying the transaction would duplicate it.
      try {
        commit(prepared);
      } finally {
        pending = false;
        pause(false);
      }
    }
    return attempt();
  };
}
