# frozen_string_literal: true

require "rake/testtask"
require "tmpdir"

Rake::TestTask.new(:test) do |task|
  task.libs << "test"
  task.pattern = "test/*_test.rb"
  task.warning = false
end

desc "Build the site in a temporary folder; fails on broken links, missing images…"
task :check do
  Dir.mktmpdir do |dir|
    strict = File.join(dir, "strict.yml")
    File.write(strict, "theme_config:\n  checks:\n    strict: true\n")
    sh({ "JEKYLL_ENV" => "production" }, "bundle", "exec", "jekyll", "build", "--quiet",
       "--config", "_config.yml,#{strict}", "--destination", File.join(dir, "site"))
  end
end

task default: %i[test check]
