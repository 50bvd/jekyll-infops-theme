# frozen_string_literal: true
#
# _plugins/rouge_lexers.rb — syntax highlighting for what this theme shows most
# and Rouge (the highlighter of Jekyll) does not cover:
#   · ```haproxy   HAProxy configuration, a new language;
#   · ```bash      the usual administration commands and their options, added to
#                  Rouge's own shell language.
require "rouge"

module InfopsLexers
  COMMANDS = %w[
    apk apt apt-get authselect bundle bzip2 certbot chronyc composer crontab curl dig dnf docker
    docker-compose find firewall-cmd fdisk free gem getent git haproxy helm ip iptables jekyll
    journalctl jq kinit klist kubectl ldapsearch lsblk make man modprobe mount mysql nano nft nginx
    node npm npx nslookup openssl php pihole ping pip pct pvesm pveum python python3 qm realm rcctl
    reboot restic rsync ruby scp screen ss ssh ssh-keygen sss_cache su sysctl systemctl tcpdump tmux
    timedatectl top ufw umount update-initramfs useradd usermod vi vim wget xargs yum zfs zip zpool
  ].sort_by { |name| -name.length }.join("|")

  class HAProxy < Rouge::RegexLexer
    title "HAProxy"
    desc "HAProxy configuration (haproxy.cfg)"
    tag "haproxy"
    filenames "haproxy.cfg"

    SECTIONS = %w[
      backend cache crt-store defaults frontend global http-errors listen log-forward mailers
      peers program resolvers ring userlist
    ].join("|")

    state :root do
      rule %r/\s+/, Text
      rule %r/#.*$/, Comment::Single
      rule %r/^(#{SECTIONS})\b/, Keyword::Declaration, :section
      rule %r/^[a-z][\w.-]*/, Keyword, :line      # a directive shown without its indentation
      rule %r/[a-z][\w.-]*/, Keyword, :line       # the first word of a line is the directive
      rule(//) { push :line }
    end

    state :section do
      rule %r/\n/, Text, :pop!
      rule %r/#.*$/, Comment::Single
      rule %r/[^\s#]+/, Name::Class
      rule %r/[ \t]+/, Text
    end

    state :line do
      rule %r/\\\n/, Text                         # the directive goes on
      rule %r/\n/, Text, :pop!
      rule %r/[ \t]+/, Text
      rule %r/#.*$/, Comment::Single
      rule %r/"(?:\\.|[^"\\])*"/, Str::Double
      rule %r/'[^']*'/, Str::Single
      rule %r/%\[[^\]]*\]/, Str::Interpol
      rule %r/(?:if|unless|or)(?=\s)/, Keyword
      rule %r/\d+(?:\.\d+){3}(?:\/\d+)?(?::\d+)?(?=[\s,]|$)/, Num
      rule %r/\d+(?:us|ms|[smhdkMG])?(?=[\s,)}]|$)/, Num
      rule %r/-[a-z]+(?=\s)/, Name::Tag           # flags of a test: -i, -m beg
      rule %r/[{}(),!]/, Punctuation
      rule %r/\\./, Str::Escape
      rule %r/[^\s"'{}(),!\\]+/, Text
    end
  end
end

Rouge::Lexers::Shell.prepend :basic do
  rule %r/(?:#{InfopsLexers::COMMANDS})(?![\w.\/:=@-])/, Rouge::Token::Tokens::Name::Function
  rule %r/--?[A-Za-z][\w-]*/, Rouge::Token::Tokens::Name::Tag
end
