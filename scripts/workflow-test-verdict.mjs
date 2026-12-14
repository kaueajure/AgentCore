const expectedMarkers = { acceptance: 1, regression: 23 };

/** Node's dot reporter wraps after 20 results. Count all rows, including the final short row. */
export function passesWorkflowCheck(kind, { status, stdout, stderr }) {
  return (
    status === 0 &&
    stderr === '' &&
    /^(?:\.+\r?\n)*\.*$/.test(stdout) &&
    stdout.replace(/[\r\n]/g, '').length === expectedMarkers[kind]
  );
}
