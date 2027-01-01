# frozen_string_literal: true
#
# _plugins/site_checks.rb — reports what a reader would find broken, at the end
# of each build:
#   · links and images of the site that lead to a missing file, or to a missing
#     #section;
#   · posts without a description or tags, whose `image:` file does not exist, or
#     with images that have no alternative text.
# External links are not tested (a build must not depend on other sites).
#
# Config, theme_config.checks:
#   enabled: true
#   strict:  false   true = the build fails when something is reported
#   ignore:  []      paths served from elsewhere, e.g. ["/assets/img/"]
# INFOPS_CHECKS_REPORT=<file> also writes the report to that file.
require "cgi"
require "set"
require "uri"

module InfopsChecks
  LINK  = /<(?:a|link|img|script|source|video|audio|iframe)\b[^>]*?\s(?:href|src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)')/im
  SHARE = /<meta\b[^>]*\s(?:property|name)="(?:og|twitter):image"[^>]*\scontent="([^"]*)"/i
  ID    = /\s(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/i
  IMG   = /<img\b[^>]*>/im
  ALT   = /\salt\s*=\s*(?:"[^"]*\S[^"]*"|'[^']*\S[^']*')/im
  INERT = %r{<!--.*?-->|<(script|style|template)\b[^>]*>\K.*?(?=</\1>)}im

  module_function

  def settings(site)
    site.config.dig("theme_config", "checks") || {}
  end

  # Front matter, read before the other plugins complete it
  def posts(site)
    site.posts.docs.flat_map do |post|
      image = post.data["image"]
      image = image["path"] if image.is_a?(Hash)
      found = []
      found << "no description" if post.data["description"].to_s.strip.empty?
      found << "no tags" if Array(post.data["tags"]).empty?
      found << "image not found: #{image}" if local?(image) && !File.file?(File.join(site.source, image))
      found.map { |text| "#{post.relative_path}: #{text}" }
    end
  end

  def local?(path)
    !path.to_s.strip.empty? && path.to_s !~ %r{\A(?:[a-z][a-z0-9+.-]*:|//)}i
  end

  # Where a link leads: [path in the built site, section]; nil when it is external,
  # with a nil path when it leaves the site by mistake
  def target(site, page_url, link)
    link = CGI.unescapeHTML(link).strip
    own  = site.config["url"].to_s
    link = link.delete_prefix(own) if !own.empty? && link.start_with?("#{own}/")
    return unless local?(link)

    path, section = link.split("#", 2)
    path = path.to_s.split("?", 2).first.to_s
    base = site.config["baseurl"].to_s.chomp("/")
    if path.empty?
      path = page_url
    elsif !path.start_with?("/")
      slash = path.end_with?("/") ? "/" : ""
      path  = File.expand_path(path, page_url.end_with?("/") ? page_url : File.dirname(page_url)) + slash
    elsif path == base || path.start_with?("#{base}/")
      path = path.delete_prefix(base)
    else
      return [nil, ""] # "/about/" leaves a site published under a baseurl
    end
    [URI::DEFAULT_PARSER.unescape(path), URI::DEFAULT_PARSER.unescape(section.to_s)]
  end

  def file_for(site, path)
    file = File.join(site.dest, path)
    file = File.join(file, "index.html") if File.directory?(file)
    file if File.file?(file)
  end

  def links(site)
    ignored = Array(settings(site)["ignore"]).map(&:to_s)
    files   = Hash.new { |cache, path| cache[path] = file_for(site, path) }
    ids     = Hash.new { |cache, file| cache[file] = File.read(file, encoding: "UTF-8").gsub(INERT, "").scan(ID).flatten.compact.to_set }
    broken  = Hash.new { |list, text| list[text] = [] }

    (site.pages + site.documents).each do |item|
      next unless item.output && item.output_ext == ".html"

      html = item.output.gsub(INERT, "")
      (html.scan(LINK).map(&:compact).flatten + html.scan(SHARE).flatten).uniq.each do |link|
        path, section = target(site, item.url, link)
        next if section.nil? || ignored.any? { |prefix| path.to_s.start_with?(prefix) }

        file = path && files[path]
        if file.nil?
          broken["broken link: #{link}"] << item.relative_path
        elsif !section.empty? && section != "top" && file.end_with?(".html") && !ids[file].include?(section)
          broken["missing section: #{link}"] << item.relative_path
        end
      end
    end
    broken.map { |text, pages| "#{pages.first}: #{text}#{" (and #{pages.size - 1} other pages)" if pages.size > 1}" }
  end

  # Only the text of the posts: the images of the layout may be decorative
  def images(site)
    site.posts.docs.filter_map do |post|
      count = post.content.to_s.gsub(INERT, "").scan(IMG).count { |tag| tag !~ ALT }
      "#{post.relative_path}: #{count} image(s) without alternative text" if count.positive?
    end
  end

  def report(site, found)
    found.each { |text| Jekyll.logger.warn "Checks:", text }
    file = ENV["INFOPS_CHECKS_REPORT"].to_s
    File.write(file, found.map { |text| "#{text}\n" }.join) unless file.empty?
    return if found.empty? || settings(site)["strict"] != true

    raise Jekyll::Errors::FatalException, "#{found.size} problem(s) found (theme_config.checks.strict)"
  end
end

Jekyll::Hooks.register :site, :post_read do |site|
  site.config["infops_checks"] = InfopsChecks.settings(site)["enabled"] == false ? nil : InfopsChecks.posts(site)
end

# Low priority: after the plugins that add files to the built site (cover_images)
Jekyll::Hooks.register :site, :post_write, priority: :low do |site|
  next unless (found = site.config["infops_checks"])

  InfopsChecks.report(site, found + InfopsChecks.images(site) + InfopsChecks.links(site))
end
