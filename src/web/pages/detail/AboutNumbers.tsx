export function AboutNumbers() {
  return (
    <details className="about">
      <summary>About these numbers</summary>
      <p>
        We compare three weather models, GFS (US), ECMWF (Europe) and GEM (Canada), with the US National Weather Service
        forecast. The big number is the amount at least two of them reach. The range runs from the lowest to the
        highest.
      </p>
      <p>
        The Weather Service (NWS) counts for the next 5 days at US mountains where it looks that far ahead. Elsewhere, and
        for days 6 to 10, only the models count. Its forecast is for one elevation, so we leave it out far below that,
        often at the base. Its forecasters use the models too, so it isn't a fully separate opinion.
      </p>
      <p>
        The models forecast water, and we turn it into inches of snow. Cold snow is fluffier, so the same water makes more of
        it, and big storms pack down. We based this on years of snowfall measured by hand near these mountains. Real storms still vary.
      </p>
      <p>
        Today counts from now, so it leaves out snow that already fell. That is under "Last 24 h" in the list and "Today so far" on this page.
      </p>
      <p>
        Totals for several days compare what each forecast adds up to, so the days may not add up to the total. Forecasts
        often agree on a storm but not on its day.
      </p>
      <p>
        Days 6 to 10 are much less certain. GEM often ends before day 10 is over. Their total then rests on GFS and ECMWF
        only, and the range says "2 sources".
      </p>
      <p>
        Elevation only adjusts the temperature, which decides rain or snow and how fluffy the snow is. It doesn't add the
        extra snow that mountains wring out of a storm, so a favored summit can get more than shown.
      </p>
      <p>
        Base depth comes from an automatic snow station near the resort, so it can differ from the resort's own number.
      </p>
      <p>
        In the list, past snow is "measured" when a station within 10 miles has every reading: it is how much deeper the
        snow got. New snow settles, so more usually fell. Otherwise it is "estimated", which is what the models say fell
        at the summit. A station that shows nothing in a storm all the models agree on isn't used. This page shows the station and all three
        elevations.
      </p>
      <p>
        The last 24 hours run up to now, or to the station's latest reading. The previous 5 days are whole days, so
        yesterday's snow can be in both.
      </p>
      <p>Days and dates are in the mountain's timezone.</p>
    </details>
  );
}
