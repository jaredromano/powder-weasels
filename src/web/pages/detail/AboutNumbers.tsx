export function AboutNumbers() {
  return (
    <details className="about">
      <summary>About these numbers</summary>
      <p>
        We compare three weather models: GFS (US), ECMWF (Europe) and GEM (Canada). The big number is the amount at least
        two of them reach. The range runs from the lowest model to the highest.
      </p>
      <p>
        Elevation only adjusts the temperature, which decides rain or snow and how fluffy the snow is. It doesn't add the
        extra snow that mountains wring out of a storm, so a favored summit can get more than shown.
      </p>
      <p>
        Measured depth comes from an automatic station near the resort, not from the resort itself. New snow settles, so a
        change in depth is usually smaller than what fell.
      </p>
      <p>
        "Past 7 days" in the list adds up the daily gains at a station within 10 miles. An amount with ~ is what the models
        calculate fell at the summit, for mountains without a close station or with missing readings.
      </p>
      <p>Days and dates are in the mountain's timezone. Today's total includes hours that have already passed.</p>
    </details>
  );
}
