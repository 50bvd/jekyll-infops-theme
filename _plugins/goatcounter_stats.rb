# frozen_string_literal: true
#
# _plugins/goatcounter_stats.rb
# Reads the GoatCounter visitor count of the last 30 days, for the whole site,
# at build time → site.goatcounter_visitors (_includes/widget-stats.html).
# assets/js/modules/goatcounter-widget.js then refreshes it in the browser, so
# a failure here only means the number appears a moment later.
# GoatCounter → Settings → "Allow adding visitor counts on your website".
require "net/http"
require "json"

Jekyll::Hooks.register :site, :after_reset do |site|
  code = site.config.dig("analytics", "goatcounter_code").to_s
  next if ENV["JEKYLL_ENV"] != "production" || code !~ /\A[a-z0-9-]+\z/i

  begin
    # TOTAL = the whole site; any other name is the path of a single page
    uri = URI("https://#{code}.goatcounter.com/counter/TOTAL.json?start=month")
    res = Net::HTTP.start(uri.host, uri.port, use_ssl: true, open_timeout: 5, read_timeout: 5) do |http|
      http.get(uri.request_uri)
    end
    case res
    when Net::HTTPSuccess
      # "1,234", "1 234", "1.234"… depending on the account's number format
      count = JSON.parse(res.body)["count"].to_s.gsub(/\D/, "")
      site.config["goatcounter_visitors"] = count.to_i unless count.empty?
    when Net::HTTPForbidden
      Jekyll.logger.warn "GoatCounter:", 'refused: enable "Allow adding visitor counts on your website" in its settings'
    else
      Jekyll.logger.warn "GoatCounter:", "HTTP #{res.code}"
    end
  rescue StandardError => e
    Jekyll.logger.warn "GoatCounter:", "count not fetched (#{e.message})"
  end
end
